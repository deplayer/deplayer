import { useCallback, useEffect, useMemo, useState } from 'react'
import { useUIStore } from '../../uiStore'
import { useFavoriteIds } from './useFavorites'
import { buildCollectionClauses, collectionAllIdsSql, collectionCountSql } from '../../library/collection'
import { useLibrary, useLibraryQuery } from '../../library/hooks'
import type { LibraryClient, LibraryStatement } from '../../library/client'
import { countRow, idRow, queryRows } from '../../library/rows'
import { createLogger } from '../../../utils/logger'

const logger = createLogger({ namespace: 'useCollectionData' })

export interface CollectionData {
  /** Snapshot of every matching id, ordered by title then id. */
  ids: string[]
  /** Live count for the current clauses (undefined until the query lands). */
  count: number | undefined
  /** True while a (re)fetch of the id list is in flight. */
  fetching: boolean
  /** One-shot all matching ids, fresh at call time (Play All / Play Next). */
  resolveAllIds: () => Promise<string[]>
}

const COUNTED_TABLES = ['media', 'media_genres'] as const

/** Id snapshots kept across mounts (most recent last), per Library client. */
const SNAPSHOT_CACHE_LIMIT = 4
const snapshotCache = new WeakMap<LibraryClient, Map<string, string[]>>()

const cacheFor = (lib: LibraryClient): Map<string, string[]> => {
  let cache = snapshotCache.get(lib)
  if (!cache) snapshotCache.set(lib, (cache = new Map()))
  return cache
}

const remember = (lib: LibraryClient, key: string, ids: string[]): void => {
  const cache = cacheFor(lib)
  cache.delete(key)
  cache.set(key, ids)
  const oldest = cache.keys().next()
  if (cache.size > SNAPSHOT_CACHE_LIMIT && !oldest.done) cache.delete(oldest.value)
}

const snapshotKey = (s: LibraryStatement): string => `${s.sql}\u0000${JSON.stringify(s.binds ?? [])}`

interface Snapshot {
  key: string
  ids: string[]
  /** The fetch failed: shown as empty, never re-validated against the count. */
  failed?: boolean
}

/**
 * Collection data over the collection-filter module (Library cache).
 *
 * The ordered id list is one snapshot query, so the list knows its full
 * length up front (real scrollbar, jump to any row). Rows are not fetched
 * here: MusicTable loads media by id for the blocks around the viewport.
 *
 * The count is live; the snapshot is refetched when the filter or the search
 * changes, or when the live count stops matching the snapshot's length —
 * after the first sync the count rarely moves, so rows do not shift under
 * the user's scroll position. Snapshots are cached across mounts, so coming
 * back to a view renders at once and only refetches if the count moved.
 *
 * @example
 * ```tsx
 * const { ids, count, resolveAllIds } = useCollectionData()
 * return <MusicTable tableIds={ids} total={count} resolveAllIds={resolveAllIds} />
 * ```
 */
export const useCollectionData = (): CollectionData => {
  const lib = useLibrary()
  const filters = useUIStore(s => s.activeFilters)
  const searchTerm = useUIStore(s => s.searchTerm)
  const favoriteIds = useFavoriteIds()
  const favoriteIdsArray = useMemo(() => Array.from(favoriteIds), [favoriteIds])

  // The uiStore activeFilters is a new object on every mutation, so its
  // identity is the clause memo key; the clause builder itself is pure.
  const clauses = useMemo(
    () => buildCollectionClauses(filters, searchTerm, favoriteIdsArray),
    [filters, searchTerm, favoriteIdsArray],
  )
  const countStatement = useMemo(() => collectionCountSql(clauses), [clauses])
  const allIdsStatement = useMemo(() => collectionAllIdsSql(clauses), [clauses])

  const countRows = useLibraryQuery(countRow, countStatement.sql, countStatement.binds ?? [], COUNTED_TABLES)
  const count = countRows.loading ? undefined : (countRows.rows[0]?.n ?? 0)

  const key = snapshotKey(allIdsStatement)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => {
    const cached = cacheFor(lib).get(key)
    return cached ? { key, ids: cached } : null
  })
  const [fetching, setFetching] = useState(() => !cacheFor(lib).has(key))
  // Bumped to refetch the current snapshot after it went stale.
  const [refresh, setRefresh] = useState(0)

  // Snapshot load: from the cache, else one query. Cancellation-guarded so a
  // rapid filter change can never land a stale list over a newer one.
  useEffect(() => {
    const statementKey = snapshotKey(allIdsStatement)
    const cached = cacheFor(lib).get(statementKey)
    if (cached) {
      setSnapshot({ key: statementKey, ids: cached })
      setFetching(false)
      return
    }
    let cancelled = false
    setFetching(true)
    queryRows(lib, idRow, allIdsStatement.sql, allIdsStatement.binds).then(
      (rows) => {
        if (cancelled) return
        const ids = rows.map((r) => r.id)
        remember(lib, statementKey, ids)
        setSnapshot({ key: statementKey, ids })
        setFetching(false)
      },
      (error: unknown) => {
        logger.error('Id list fetch failed', error)
        if (cancelled) return
        setSnapshot({ key: statementKey, ids: [], failed: true })
        setFetching(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [lib, allIdsStatement, refresh])

  // Staleness: the count and the snapshot share their clauses, so a count
  // (for these clauses, not the previous filter's) that no longer equals the
  // snapshot's length means the library changed.
  const countIsCurrent = countRows.current
  useEffect(() => {
    if (fetching || !countIsCurrent || count === undefined) return
    if (!snapshot || snapshot.key !== key || snapshot.failed || count === snapshot.ids.length) return
    cacheFor(lib).delete(key)
    setRefresh((n) => n + 1)
  }, [lib, key, count, countIsCurrent, snapshot, fetching])

  const ids = snapshot?.ids ?? EMPTY_IDS

  const resolveAllIds = useCallback(async (): Promise<string[]> => {
    try {
      return (await queryRows(lib, idRow, allIdsStatement.sql, allIdsStatement.binds)).map((r) => r.id)
    } catch (error) {
      logger.error('All-ids resolution failed', error)
      return []
    }
  }, [lib, allIdsStatement])

  return { ids, count, fetching, resolveAllIds }
}

const EMPTY_IDS: string[] = []
