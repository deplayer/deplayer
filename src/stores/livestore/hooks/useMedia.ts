import { queryDb } from '@livestore/livestore'
import { useMemo, useRef } from 'react'
import { useAppStore } from '../store'
import { tables } from '../schema'
import { useFavoriteIds } from './useFavorites'
import { usePlayCounts, withPlayCounts } from './usePlayCounts'
import { buildCollectionClauses, collectionAllIdsSql, parseIds, type Filter } from '../../library/collection'
import { useLibraryQuery, useMediaRows } from '../../library/hooks'
import type { MediaRow } from '../../../types/media'
import { rawToMediaRow } from '../transformMedia'

/**
 * Media Query Hooks — over the Library cache (CONTEXT.md).
 *
 * Library reads are async: every hook returns its empty value ([] or null)
 * until the first result lands, then stays live on library writes. Play
 * counts come from LiveStore's playback_history.
 */

const MEDIA = ['media'] as const

/** A single media item by id; null while loading or when absent. */
export const useMediaById = (id: string | null | undefined): MediaRow | null => {
  const rows = useMediaRows(id ? 'SELECT * FROM media WHERE id = ? LIMIT 1' : null, id ? [id] : [])
  const counts = usePlayCounts()
  return useMemo(() => (rows[0] ? (withPlayCounts(rows, counts)[0] ?? null) : null), [rows, counts])
}

/** Library tracks by an artist, by title. */
export const useMediaByArtist = (artistId: string | null | undefined): MediaRow[] =>
  useMediaRows(
    artistId ? 'SELECT * FROM media WHERE artistId = ? AND outside = 0 ORDER BY title' : null,
    artistId ? [artistId] : [],
  )

/** Library tracks on an album, by track then title. */
export const useMediaByAlbum = (albumId: string | null | undefined): MediaRow[] =>
  useMediaRows(
    albumId ? 'SELECT * FROM media WHERE albumId = ? AND outside = 0 ORDER BY track, title' : null,
    albumId ? [albumId] : [],
  )

/** Escape LIKE wildcards so a user term containing %/_/\ matches literally. */
const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`

const SEARCH_WHERE = `outside = 0 AND (title LIKE ? ESCAPE '\\' OR artistName LIKE ? ESCAPE '\\')`

/** Library tracks whose title or artist contains the term. */
export const useSearchMedia = (searchTerm: string | undefined | null, limit = 100): MediaRow[] => {
  const term = (searchTerm ?? '').trim()
  const pattern = likePattern(term)
  return useMediaRows(term ? `SELECT * FROM media WHERE ${SEARCH_WHERE} LIMIT ?` : null, term ? [pattern, pattern, limit] : [])
}

/** Ids of library tracks whose title or artist contains the term. */
export const useSearchMediaIds = (searchTerm: string | undefined | null, limit = 100): string[] => {
  const term = (searchTerm ?? '').trim()
  const pattern = likePattern(term)
  const { rows } = useLibraryQuery<{ id: string }>(
    term ? `SELECT id FROM media WHERE ${SEARCH_WHERE} LIMIT ?` : null,
    term ? [pattern, pattern, limit] : [],
    MEDIA,
  )
  return useMemo(() => rows.map((r) => r.id), [rows])
}

/** Recently played media, newest first, once each (history lives in LiveStore). */
export const useRecentlyPlayed = (limit = 20): MediaRow[] => {
  const store = useAppStore()
  const recentIds = store.useQuery(
    queryDb(tables.playbackHistory.select('mediaId').orderBy('playedAt', 'desc').limit(limit)),
  )
  // Single-column select plucks: rows are mediaId strings, newest first.
  const mediaIds = useMemo(() => [...new Set(recentIds)], [recentIds])
  const mediaMap = useMediaMapForIds(mediaIds)
  return useMemo(() => mediaIds.flatMap((id) => mediaMap[id] ?? []), [mediaIds, mediaMap])
}

/** Most played library tracks by playback_history count. */
export const useMostPlayed = (limit = 20): MediaRow[] => {
  const counts = usePlayCounts()
  const topIds = useMemo(
    () => [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id),
    [counts],
  )
  // Over-fetch: outside or removed tracks drop out of the top list.
  const candidates = useMemo(() => topIds.slice(0, limit * 2), [topIds, limit])
  const mediaMap = useMediaMapForIds(candidates)
  return useMemo(
    () =>
      withPlayCounts(
        candidates.flatMap((id) => (mediaMap[id] && !mediaMap[id].outside ? [mediaMap[id]] : [])),
        counts,
      ).slice(0, limit),
    [candidates, mediaMap, counts, limit],
  )
}

/** Filtered media ids for a collection filter (no search term), live. */
export const useFilteredMedia = (filters: Filter): string[] => {
  const favoriteIds = useFavoriteIds()
  const favoriteIdsArray = useMemo(() => Array.from(favoriteIds), [favoriteIds])
  const statement = useMemo(
    () => collectionAllIdsSql(buildCollectionClauses(filters, '', favoriteIdsArray)),
    [filters, favoriteIdsArray],
  )
  const { rows } = useLibraryQuery<{ id: string }>(statement.sql, statement.binds ?? [], ['media', 'media_genres'])
  return useMemo(() => parseIds(rows), [rows])
}

/**
 * Soft ceiling on caller-supplied id lists. Above this, the IN-list query
 * and the materialized JS map dominate render cost (see the OOM postmortem
 * in docs/plans/2026-05-26-pwa-install-oom-design.md).
 */
const MEDIA_MAP_SOFT_CAP = 500
let mediaMapOverCapWarned = false

type MediaCells = Readonly<Record<string, string | number | null>>
type ParsedMediaRow = { cells: MediaCells; row: MediaRow | null }

/** SQLite cells are primitives, so a shallow comparison is exact. */
const sameCells = (a: MediaCells, b: MediaCells) => {
  for (const key in b) if (a[key] !== b[key]) return false
  return true
}

/**
 * Media rows for specific ids, keyed by id. Rows whose cells are unchanged
 * keep their object identity across refetches, so memoized rows skip
 * re-rendering when a window moves or an unrelated row changes.
 */
export const useMediaMapForIds = (ids: string[]): Record<string, MediaRow> => {
  const validIds = useMemo(() => ids.filter((id): id is string => typeof id === 'string' && id.length > 0), [ids])

  if (validIds.length > MEDIA_MAP_SOFT_CAP && !mediaMapOverCapWarned) {
    mediaMapOverCapWarned = true
    console.warn(
      `[useMediaMapForIds] subscribed to ${validIds.length} ids (cap ${MEDIA_MAP_SOFT_CAP}). ` +
        `Use useMediaById per row or paginate.`,
    )
  }

  const { rows } = useLibraryQuery<MediaCells>(
    validIds.length > 0 ? `SELECT * FROM media WHERE id IN (${validIds.map(() => '?').join(',')})` : null,
    validIds,
    MEDIA,
  )

  const parsedRef = useRef(new Map<string, ParsedMediaRow>())
  return useMemo(() => {
    const previous = parsedRef.current
    const next = new Map<string, ParsedMediaRow>()
    const map: Record<string, MediaRow> = {}
    for (const cells of rows) {
      const id = String(cells.id)
      const cached = previous.get(id)
      const entry = cached && sameCells(cached.cells, cells) ? cached : { cells, row: rawToMediaRow(cells) }
      if (!entry.row) continue
      next.set(id, entry)
      map[id] = entry.row
    }
    parsedRef.current = next
    return map
  }, [rows])
}
