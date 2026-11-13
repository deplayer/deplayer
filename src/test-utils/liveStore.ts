import { makeAdapter } from '@livestore/adapter-node'
import { createStorePromise, type Store } from '@livestore/livestore'
import { schema } from '../stores/livestore/schema'
import { mediaEvents } from '../stores/livestore/events/media'

export type TestLiveStore = Store<typeof schema>

let storeCount = 0

/**
 * A real in-memory LiveStore with the app schema, so tests see the row
 * shapes queries actually return (e.g. single-column selects pluck to
 * plain values). Shut it down with `store.shutdownPromise()`.
 */
export const makeTestStore = (): Promise<TestLiveStore> =>
  createStorePromise({
    schema,
    adapter: makeAdapter({ storage: { type: 'in-memory' } }),
    // LiveStore accepts only alphanumerics, `_` and `-` in store ids.
    storeId: `test-store-${++storeCount}`,
  })

/**
 * Stand-in for `useAppStore()` backed by a real store. `useQuery` reads
 * synchronously and is not reactive: call `rerender()` after commits.
 *
 * @example
 * vi.mock('../store', () => ({ useAppStore: () => appStoreFor(store) }))
 */
export const appStoreFor = (store: TestLiveStore) => ({
  useQuery: (query: Parameters<TestLiveStore['query']>[0]) => store.query(query),
})

type SyncItem = Parameters<typeof mediaEvents.mediaBulkAdded>[0]['media'][number]

/**
 * Store media rows the way the app does: library items via
 * v1.MediaBulkAdded, `outside: true` items via v1.OutsideMediaStored.
 */
export const storeMedia = (store: TestLiveStore, items: ReadonlyArray<SyncItem & { outside?: boolean }>) => {
  const strip = (item: SyncItem & { outside?: boolean }): SyncItem => {
    const copy = { ...item }
    delete copy.outside
    return copy
  }
  const library = items.filter((item) => !item.outside).map(strip)
  const outside = items.filter((item) => item.outside).map(strip)
  if (library.length > 0) store.commit(mediaEvents.mediaBulkAdded({ media: library }))
  if (outside.length > 0) store.commit(mediaEvents.outsideMediaStored({ media: outside }))
}
