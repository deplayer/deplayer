import { useCallback, useEffect, useMemo, useState } from 'react'
import { useUIStore } from '../../uiStore'
import { useFavoriteIds } from './useFavorites'
import { buildCollectionClauses, collectionAllIdsSql, collectionCountSql, parseIds } from '../../library/collection'
import { useLibrary, useLibraryQuery } from '../../library/hooks'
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

/**
 * Collection data over the collection-filter module (Library cache).
 *
 * The ordered id list is one snapshot query, so the list knows its full
 * length up front (real scrollbar, jump to any row). Rows are not fetched
 * here: MusicTable loads media by id for the blocks around the viewport.
 * The count is live; the snapshot is refetched when the filter, the search
 * or the count changes — after the first sync the count rarely moves, so
 * rows do not shift under the user's scroll position.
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

  const countRows = useLibraryQuery<{ count: number }>(countStatement.sql, countStatement.binds ?? [], COUNTED_TABLES)
  const count = countRows.loading ? undefined : Number(countRows.rows[0]?.count ?? 0)

  const [ids, setIds] = useState<string[]>([])
  const [fetching, setFetching] = useState(true)

  // Snapshot fetch: cancellation-guarded so a rapid filter change can never
  // land a stale list over a newer one.
  useEffect(() => {
    let cancelled = false
    setFetching(true)
    lib.query(allIdsStatement.sql, allIdsStatement.binds).then(
      (rows) => {
        if (cancelled) return
        setIds(parseIds(rows))
        setFetching(false)
      },
      (error: unknown) => {
        logger.error('Id list fetch failed', error)
        if (cancelled) return
        setIds([])
        setFetching(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [lib, allIdsStatement, count])

  const resolveAllIds = useCallback(async (): Promise<string[]> => {
    try {
      return parseIds(await lib.query(allIdsStatement.sql, allIdsStatement.binds))
    } catch (error) {
      logger.error('All-ids resolution failed', error)
      return []
    }
  }, [lib, allIdsStatement])

  return { ids, count, fetching, resolveAllIds }
}
