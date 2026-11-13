import { useAppStore } from '../store'
import { queryDb, Schema } from '@livestore/livestore'
import { tables } from '../schema'
import { NO_MATCH_ID } from '../query'
import { useMemo, useRef } from 'react'
import { buildCollectionClauses, collectionAllIdsQuery, parseIds, type Filter } from '../collection/filter'
import { useFavoriteIds } from './useFavorites'

import type { MediaRow } from '../../../types/media'
import { rawToMediaRow } from '../transformMedia'

/** Parse raw LiveStore rows into MediaRow, dropping nulls. */
function toRows(raw: unknown): MediaRow[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((x) => rawToMediaRow(x) ?? [])
}

// Idle-state convention: every hook's empty-input branch returns a `media`
// query with an impossible-id filter (same pattern as useMediaById below).
// NEVER point these at another table (e.g. sync_state): the sync saga writes
// sync_state once per streamed page (sagas/collection/index.ts), which would
// re-invalidate every idle subscriber on every page during hydration.

/**
 * Media Query Hooks
 * 
 * These hooks provide reactive access to media data from LiveStore.
 * They automatically update when the underlying data changes.
 * 
 * Hooks return raw MediaRow objects (flat fields, JSON fields parsed).
 */

/**
 * Get a single media item by ID
 * 
 * @example
 * ```tsx
 * const media = useMediaById('media-123')
 * if (!media) return <div>Not found</div>
 * return <div>{media.title}</div>
 * ```
 */
export const useMediaById = (id: string | null | undefined) => {
  const store = useAppStore()
  const result = store.useQuery(
    queryDb(
      id 
        ? tables.media.select().where('id', '=', id).limit(1)
        : tables.media.select().where('id', '=', NO_MATCH_ID).limit(1) // Return empty if no id
    )
  )
  const rawMedia = (result as unknown[])[0] ?? null
  return rawToMediaRow(rawMedia)
}

/**
 * Get all media by artist ID
 * 
 * @example
 * ```tsx
 * const tracks = useMediaByArtist('artist-123')
 * return <div>{tracks.length} tracks by this artist</div>
 * ```
 */
export const useMediaByArtist = (artistId: string | null | undefined) => {
  const store = useAppStore()
  const rawMedia = store.useQuery(
    queryDb(
      artistId
        ? tables.media
            .select()
            .where('artistId', '=', artistId)
            .where('outside', '=', false)
            .orderBy('title', 'asc')
        : tables.media.select().where('id', '=', NO_MATCH_ID) // Return empty if no artistId
    )
  )
  
  return useMemo(() => toRows(rawMedia), [rawMedia])
}

/**
 * Get all media by album ID
 * 
 * @example
 * ```tsx
 * const tracks = useMediaByAlbum('album-123')
 * return <div>{tracks.length} tracks in this album</div>
 * ```
 */
export const useMediaByAlbum = (albumId: string | null | undefined) => {
  const store = useAppStore()
  const rawMedia = store.useQuery(
    queryDb(
      albumId
        ? tables.media
            .select()
            .where('albumId', '=', albumId)
            .where('outside', '=', false)
            .orderBy('track', 'asc') // Order by track number
            .orderBy('title', 'asc')
        : tables.media.select().where('id', '=', NO_MATCH_ID) // Return empty if no albumId
    )
  )
  
  return useMemo(() => toRows(rawMedia), [rawMedia])
}

/**
 * Search media by title and artist name using LIKE queries
 * 
 * Note: This is not as efficient as FTS5 but works without the FTS extension.
 * LiveStore doesn't support OR conditions, so we fetch results for both
 * title and artist matches separately and merge them client-side.
 * 
 * Performance: LIKE queries use the idx_media_title and idx_media_artistName indexes.
 * 
 * @param searchTerm - Search term to match against title and artist name
 * @param limit - Maximum number of results to return (default: 100)
 * @returns Array of Media objects matching the search term
 * 
 * @example
 * ```tsx
 * const results = useSearchMedia('bohemian')
 * return <div>Found {results.length} matches</div>
 * ```
 */
export const useSearchMedia = (searchTerm: string | undefined | null, limit = 100) => {
  const store = useAppStore()
  // Normalize search term - ensure it's always a valid string
  const term = (searchTerm ?? '').trim()
  const hasSearch = term.length > 0
  
  // Use useMemo to create stable query objects
  const titleQuery = useMemo(() => {
    if (!hasSearch || !term) return queryDb(tables.media.select().where('id', '=', NO_MATCH_ID).limit(limit))
    return queryDb(
      tables.media
        .select()
        .where('title', 'LIKE', `%${term}%`)
        .where('outside', '=', false)
        .limit(limit)
    )
  }, [hasSearch, term, limit])
  
  const artistQuery = useMemo(() => {
    if (!hasSearch || !term) return queryDb(tables.media.select().where('id', '=', NO_MATCH_ID).limit(limit))
    return queryDb(
      tables.media
        .select()
        .where('artistName', 'LIKE', `%${term}%`)
        .where('outside', '=', false)
        .limit(limit)
    )
  }, [hasSearch, term, limit])
  
  // Search by title
  const titleMatches = store.useQuery(titleQuery)
  
  // Search by artist name
  const artistMatches = store.useQuery(artistQuery)
  
  return useMemo(() => {
    if (!hasSearch) return []
    
    // Merge results and deduplicate by ID
    const titleResults = Array.isArray(titleMatches) ? titleMatches : []
    const artistResults = Array.isArray(artistMatches) ? artistMatches : []
    
    const seenIds = new Set<string>()
    const mergedResults: MediaRow[] = []
    
    // Add title matches first (prioritize exact title matches)
    // Guard against undefined/null IDs
    for (const m of [...titleResults, ...artistResults]) {
      const row = rawToMediaRow(m)
      if (row?.id && !seenIds.has(row.id)) {
        seenIds.add(row.id)
        mergedResults.push(row)
      }
    }
    
    // Limit total results
    return mergedResults.slice(0, limit)
  }, [titleMatches, artistMatches, hasSearch, limit])
}

/**
 * Search media and return only IDs (optimized for Collection view)
 * 
 * This is more efficient than useSearchMedia when you only need IDs
 * for rendering in MusicTable.
 * 
 * @param searchTerm - Search term to match
 * @param limit - Maximum results (default: 100)
 * @returns Array of media IDs
 * 
 * @example
 * ```tsx
 * const mediaIds = useSearchMediaIds('bohemian')
 * return <MusicTable mediaIds={mediaIds} />
 * ```
 */
export const useSearchMediaIds = (searchTerm: string | undefined | null, limit = 100) => {
  const store = useAppStore()
  const term = (searchTerm ?? '').trim()
  const hasSearch = term.length > 0

  const titleQuery = useMemo(() => {
    if (!hasSearch || !term) {
      return queryDb(tables.media.select('id').where('id', '=', NO_MATCH_ID).limit(limit))
    }
    return queryDb(
      tables.media
        .select('id')
        .where('title', 'LIKE', `%${term}%`)
        .where('outside', '=', false)
        .limit(limit)
    )
  }, [hasSearch, term, limit])

  const artistQuery = useMemo(() => {
    if (!hasSearch || !term) {
      return queryDb(tables.media.select('id').where('id', '=', NO_MATCH_ID).limit(limit))
    }
    return queryDb(
      tables.media
        .select('id')
        .where('artistName', 'LIKE', `%${term}%`)
        .where('outside', '=', false)
        .limit(limit)
    )
  }, [hasSearch, term, limit])
  
  // Single-column selects pluck: both results are id strings.
  const titleMatches = store.useQuery(titleQuery)
  const artistMatches = store.useQuery(artistQuery)

  return useMemo(() => {
    // Early return for no search - most common case on /collection page
    if (!hasSearch) return []
    return [...new Set([...titleMatches, ...artistMatches])].slice(0, limit)
  }, [titleMatches, artistMatches, hasSearch, limit])
}

/**
 * Get recently played media from the playback_history table.
 *
 * Uses a separate table so that playing a track doesn't invalidate
 * all media-table reactive queries (which caused O(4K) re-renders).
 */
export const useRecentlyPlayed = (limit = 20) => {
  const store = useAppStore()

  const recentIds = store.useQuery(
    queryDb(
      tables.playbackHistory
        .select('mediaId')
        .orderBy('playedAt', 'desc')
        .limit(limit)
    )
  )

  // Single-column select plucks: rows are mediaId strings, newest first.
  const mediaIds = useMemo(() => [...new Set(recentIds)], [recentIds])

  const mediaMap = useMediaMapForIds(mediaIds)

  return useMemo(() => {
    return mediaIds
      .map(id => mediaMap[id])
      .filter((x): x is MediaRow => Boolean(x))
  }, [mediaIds, mediaMap])
}

/**
 * Get most played media (sorted by playCount)
 * 
 * @param limit - Number of items to return (default 20)
 * 
 * @example
 * ```tsx
 * const topTracks = useMostPlayed(50)
 * return <div>Top 50 most played tracks</div>
 * ```
 */
export const useMostPlayed = (limit = 20) => {
  const store = useAppStore()
  // Query media with playCount > 0, sorted by playCount descending
  // This is more efficient than loading all and filtering in JS
  const rawMedia = store.useQuery(
    queryDb(
      tables.media
        .select()
        .where({ playCount: { op: '>', value: 0 }, outside: false })
        .orderBy('playCount', 'desc')
        .limit(limit)
    )
  )
  
  return useMemo(() => toRows(rawMedia), [rawMedia])
}

/**
 * Filtered media IDs for a collection filter.
 *
 * A thin adapter over the collection-filter module: builds the clause set
 * (no search term) and subscribes to the all-ids query. All match
 * semantics live in `collection/filter.ts`.
 *
 * @param filters - Collection filter value
 * @returns Array of filtered media IDs
 */
export const useFilteredMedia = (filters: Filter) => {
  const store = useAppStore()
  const favoriteIds = useFavoriteIds()
  const favoriteIdsArray = useMemo(() => Array.from(favoriteIds), [favoriteIds])

  // Thin adapter: all match semantics live in the collection-filter
  // module; this hook only subscribes to the all-ids query it builds.
  const clauses = useMemo(
    () => buildCollectionClauses(filters, '', favoriteIdsArray),
    [filters, favoriteIdsArray],
  )
  const allIdsQuery = useMemo(() => collectionAllIdsQuery(clauses), [clauses])

  const activeRaw = store.useQuery(allIdsQuery as Parameters<typeof store.useQuery>[0])

  return useMemo(() => parseIds(activeRaw), [activeRaw])
}

/**
 * Get a map of media objects for specific IDs only
 * More efficient than useMediaMap() when you only need a subset
 * 
 * This implements the "clear loading pattern":
 * 1. Get IDs from filtering/search (fast, ID-only queries)
 * 2. Load full objects only for those IDs (efficient, targeted query)
 * 
 * @param ids - Array of media IDs to load
 * @returns Map of media objects keyed by ID
 * 
 * @example
 * ```tsx
 * // Clear pattern: IDs first, then hydrate
 * const filteredIds = useFilteredMedia(filters)
 * const visibleIds = filteredIds.slice(0, 50) // Pagination
 * const mediaMap = useMediaMapForIds(visibleIds) // Only load first 50
 * ```
 */
/**
 * Soft ceiling on caller-supplied id lists. Above this, the IN-list query
 * and the materialized JS map dominate render cost (see the OOM postmortem
 * in docs/plans/2026-05-26-pwa-install-oom-design.md). PlayerContainer's
 * always-mounted subscription to the whole queue was the symptom; the cap
 * is a structural tripwire so the next caller can't slip past silently.
 */
const MEDIA_MAP_SOFT_CAP = 500
let mediaMapOverCapWarned = false

export const useMediaMapForIds = (ids: string[]) => {
  const store = useAppStore()
  // Filter out any undefined/null values and ensure we have valid string IDs
  const validIds = useMemo(
    () => ids.filter((id): id is string => typeof id === 'string' && id.length > 0),
    [ids],
  )

  if (validIds.length > MEDIA_MAP_SOFT_CAP && !mediaMapOverCapWarned) {
    mediaMapOverCapWarned = true
    console.warn(
      `[useMediaMapForIds] subscribed to ${validIds.length} ids (cap ${MEDIA_MAP_SOFT_CAP}). ` +
        `Use useMediaById per row or paginate.`,
    )
  }

  // Raw SQL with a pass-through schema: the query builder's result schema
  // decodes every column of every row through Effect Schema on each run,
  // which dominated the cost of the queue's scroll window. JSON columns are
  // parsed by rawToMediaRow instead, and only for rows that changed.
  const query = useMemo(() => queryDb({
    query: validIds.length > 0
      ? `SELECT * FROM media WHERE id IN (${validIds.map(() => '?').join(',')})`
      : 'SELECT * FROM media WHERE id = ?',
    bindValues: validIds.length > 0 ? validIds : [NO_MATCH_ID],
    schema: RAW_ROWS,
    queriedTables: MEDIA_TABLE,
  }), [validIds])

  // SELECT * on `media` yields one object of primitive cells per row.
  const rawMedia = store.useQuery(query) as ReadonlyArray<MediaCells>

  // Reuse the parsed MediaRow of a row whose cells are unchanged, so a moving
  // window (or an unrelated write) keeps row identities and memoized rows
  // skip re-rendering.
  const parsedRef = useRef(new Map<string, ParsedMediaRow>())
  return useMemo(() => {
    const previous = parsedRef.current
    const next = new Map<string, ParsedMediaRow>()
    const map: Record<string, MediaRow> = {}
    for (const cells of rawMedia) {
      const id = String(cells.id)
      const cached = previous.get(id)
      const entry = cached && sameCells(cached.cells, cells) ? cached : { cells, row: rawToMediaRow(cells) }
      if (!entry.row) continue
      next.set(id, entry)
      map[id] = entry.row
    }
    parsedRef.current = next
    return map
  }, [rawMedia])
}

const RAW_ROWS = Schema.Array(Schema.Unknown)
const MEDIA_TABLE = new Set(['media'])

type MediaCells = Readonly<Record<string, string | number | null>>
type ParsedMediaRow = { cells: MediaCells; row: MediaRow | null }

/** SQLite cells are primitives, so a shallow comparison is exact. */
const sameCells = (a: MediaCells, b: MediaCells) => {
  for (const key in b) if (a[key] !== b[key]) return false
  return true
}

