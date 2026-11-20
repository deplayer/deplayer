/**
 * Collection filter module (Library cache SQL).
 *
 * Owns every match semantic for the collection list as SQL clauses, and
 * builds two statements from those clauses:
 *
 * - `collectionCountSql` — the count, re-run live on library writes.
 * - `collectionAllIdsSql` — the ordered id list. The Collection view
 *   snapshots it (rows are fetched per visible block by id), and one-shot
 *   consumers (Play All, smart playlists) read it whole.
 *
 * Both share one clause builder, so the WHERE semantics cannot drift
 * between the count and the ids it counts.
 *
 * Match semantics (parity with the previous client-side predicate):
 * - OR within a category, AND across categories.
 * - Genres match exactly via the indexed `media_genres` read model.
 * - Providers match exactly by token in the denormalized `providersFlat` CSV.
 * - Outside tracks are excluded unless the favorites filter is on; favorite
 *   ids come from LiveStore and arrive here as binds.
 */

import type { LibraryStatement } from './client'

export interface Filter {
  genres: string[]
  types: string[]
  artists: string[]
  providers: string[]
  favorites: boolean
}

export const EMPTY_FILTER: Filter = {
  genres: [],
  types: [],
  artists: [],
  providers: [],
  favorites: false,
}

/**
 * Filters a smart playlist persists (no favorites field in the event
 * schema, so that shape is a projection of Filter).
 */
export type SmartPlaylistFilters = Pick<Filter, 'genres' | 'types' | 'artists' | 'providers'>

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string')

/**
 * Normalize a loosely-typed filter (persisted smart-playlist rows, legacy
 * shapes with string-array favorites) into a canonical Filter.
 */
export const parseFilter = (raw: Record<string, unknown> | null | undefined): Filter => {
  if (!raw) return EMPTY_FILTER
  const toList = (value: unknown): string[] => (isStringArray(value) ? value : [])
  const rawFavorites = raw.favorites
  return {
    genres: toList(raw.genres),
    types: toList(raw.types),
    artists: toList(raw.artists),
    providers: toList(raw.providers),
    favorites:
      rawFavorites === true ||
      (Array.isArray(rawFavorites) && rawFavorites.includes('true')),
  }
}

/** Parse raw query results into string IDs (flat string arrays or {id} rows). */
export const parseIds = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  const ids: string[] = []
  for (const r of raw) {
    if (typeof r === 'string') {
      ids.push(r)
      continue
    }
    if (r && typeof r === 'object' && 'id' in r && typeof (r as Record<string, unknown>).id === 'string') {
      ids.push((r as Record<string, string>).id)
    }
  }
  return ids
}

// ---------------------------------------------------------------------------
// Clause builder — the single owner of match semantics
// ---------------------------------------------------------------------------

export interface CollectionClauses {
  /** Empty string when unfiltered; otherwise a `?`-parameterized predicate. */
  readonly where: string
  /** Positional binds, in `?` appearance order (array form is required). */
  readonly bindValues: readonly string[]
  /** Genre filters require the indexed media_genres join. */
  readonly genreJoin: boolean
}
/**
 * Predicate excluding Outside tracks; shared by every collection-style query.
 * The unary `+` keeps SQLite off idx_media_outside (nearly every row matches
 * it) so ordered queries walk idx_media_title instead of sorting the whole
 * library in a temp b-tree: 63k-row id list 557 ms → 267 ms in dev.
 */
export const OUTSIDE_EXCLUDED = '+m.outside = 0'

/** Escape LIKE wildcards so a user term containing %/_/\\ matches literally. */
const escapeLike = (term: string): string => term.replace(/[\\%_]/g, (ch) => `\\${ch}`)

export const buildCollectionClauses = (
  filter: Filter,
  searchTerm: string,
  favoriteIds: readonly string[],
): CollectionClauses => {
  // Favorites active with nothing favorited can never match; keep one query
  // shape by short-circuiting to an unsatisfiable predicate.
  if (filter.favorites && favoriteIds.length === 0) {
    return { where: '1 = 0', bindValues: [], genreJoin: false }
  }

  const clauses: string[] = []
  // Positional binds in `?` appearance order. MUST stay an array: LiveStore's
  // prepareBindValues maps object-form keys to `$key` named params and drops
  // keys whose text is absent from the SQL, so numeric-keyed objects can
  // never feed positional placeholders.
  const bindValues: string[] = []

  if (filter.genres.length > 0) {
    clauses.push(`mg.genre IN (${filter.genres.map(() => '?').join(',')})`)
    bindValues.push(...filter.genres)
  }

  if (filter.artists.length > 0) {
    clauses.push(`m.artistId IN (${filter.artists.map(() => '?').join(',')})`)
    bindValues.push(...filter.artists)
  }

  if (filter.types.length > 0) {
    clauses.push(`m.type IN (${filter.types.map(() => '?').join(',')})`)
    bindValues.push(...filter.types)
  }

  if (filter.favorites) {
    clauses.push(`m.id IN (${favoriteIds.map(() => '?').join(',')})`)
    bindValues.push(...favoriteIds)
  } else {
    // Outside tracks are never part of the collection; the one exception is
    // a hearted one under the favorites filter (pending acquisition).
    clauses.push(OUTSIDE_EXCLUDED)
  }

  if (filter.providers.length > 0) {
    // Exact token match against the denormalized CSV: ',a,' never matches
    // a provider key that merely contains 'a' as a substring.
    const tokenLikes = filter.providers.map(() => `(',' || m.providersFlat || ',') LIKE ? ESCAPE '\\'`)
    clauses.push(`(${tokenLikes.join(' OR ')})`)
    bindValues.push(...filter.providers.map(provider => `,${provider},`))
  }

  const term = searchTerm.trim()
  if (term.length >= 3) {
    clauses.push(
      `(m.title LIKE ? ESCAPE '\\' OR m.artistName LIKE ? ESCAPE '\\' OR m.albumName LIKE ? ESCAPE '\\')`,
    )
    const pattern = `%${escapeLike(term)}%`
    bindValues.push(pattern, pattern, pattern)
  }

  return {
    where: clauses.join(' AND '),
    bindValues,
    genreJoin: filter.genres.length > 0,
  }
}

// ---------------------------------------------------------------------------
// Statements — both share the clauses, so the count and ids cannot drift
// ---------------------------------------------------------------------------

const fromSql = (c: CollectionClauses): string =>
  c.genreJoin ? 'FROM media m INNER JOIN media_genres mg ON mg.mediaId = m.id' : 'FROM media m'

const whereSql = (c: CollectionClauses): string => (c.where.length > 0 ? ` WHERE ${c.where}` : '')

/** Count for the clauses (DISTINCT when the genre join fans out); one row `{ count }`. */
export const collectionCountSql = (c: CollectionClauses): LibraryStatement => ({
  sql: `SELECT COUNT(${c.genreJoin ? 'DISTINCT ' : ''}m.id) AS count ${fromSql(c)}${whereSql(c)}`,
  binds: c.bindValues,
})

/** All matching ids in title order, as `{ id }` rows. */
export const collectionAllIdsSql = (c: CollectionClauses): LibraryStatement => ({
  sql:
    `SELECT ${c.genreJoin ? 'DISTINCT ' : ''}m.id AS id ${fromSql(c)}${whereSql(c)}` +
    ` ORDER BY m.title ASC, m.id ASC`,
  binds: c.bindValues,
})
