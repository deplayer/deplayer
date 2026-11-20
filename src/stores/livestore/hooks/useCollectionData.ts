import { useAppStore } from '../store'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useUIStore } from '../../uiStore'
import { useFavoriteIds } from './useFavorites'
import {
  buildCollectionClauses,
  collectionAllIdsQuery,
  collectionCountQuery,
  parseIds,
} from '../collection/filter'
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

/**
 * Collection data over the collection-filter module.
 *
 * The ordered id list is one snapshot query per filter/search change, so the
 * list knows its full length up front (real scrollbar, jump to any row). Rows
 * are not fetched here: MusicTable loads media by id for the blocks around
 * the viewport. The snapshot is not subscribed, so provider sync cannot shift
 * rows under the user's scroll position; the count is a separate live query.
 *
 * @example
 * ```tsx
 * const { ids, count, resolveAllIds } = useCollectionData()
 * return <MusicTable tableIds={ids} total={count} resolveAllIds={resolveAllIds} />
 * ```
 */
export const useCollectionData = (): CollectionData => {
  const store = useAppStore()
  // LiveStore's store instance is fixed once booted (the provider suspends
  // until ready). Capture it in a ref: the snapshot effect below keys on
  // query identity only, so a hypothetical unstable useAppStore return can
  // never turn it into a fetch loop.
  const storeRef = useRef(store)
  storeRef.current = store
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

  const [ids, setIds] = useState<string[]>([])
  const [fetching, setFetching] = useState(true)

  // Memoized query objects keep identity stable across renders (useQuery
  // keys its subscription by query identity).
  const countQuery = useMemo(() => collectionCountQuery(clauses), [clauses])
  const allIdsQuery = useMemo(() => collectionAllIdsQuery(clauses), [clauses])

  // Snapshot fetch: cancellation-guarded so a rapid filter change can never
  // land a stale list over a newer one.
  useEffect(() => {
    let cancelled = false
    setFetching(true)
    // store.query's typing resolves sync-or-async depending on query kind,
    // so await inside an IIFE instead of chaining .then on a maybe-promise.
    void (async () => {
      try {
        const next = parseIds(await storeRef.current.query(allIdsQuery))
        if (cancelled) return
        setIds(next)
      } catch (error) {
        logger.error('Id list fetch failed', error)
        if (cancelled) return
        setIds([])
      }
      setFetching(false)
    })()
    return () => {
      cancelled = true
    }
  }, [allIdsQuery])

  // Live count — the only subscribed query, so sync ticks stay O(aggregate).
  const countRaw = store.useQuery(countQuery as Parameters<typeof store.useQuery>[0])
  const count = useMemo(() => {
    // The count schema pins the shape to [{ count }].
    if (!Array.isArray(countRaw)) return undefined
    const first = countRaw[0]
    if (!first || typeof first !== 'object' || !('count' in first)) return undefined
    const value = first.count
    return typeof value === 'number' ? value : undefined
  }, [countRaw])

  const resolveAllIds = useCallback(async (): Promise<string[]> => {
    try {
      return parseIds(await storeRef.current.query(allIdsQuery))
    } catch (error) {
      logger.error('All-ids resolution failed', error)
      return []
    }
  }, [allIdsQuery])

  return { ids, count, fetching, resolveAllIds }
}
