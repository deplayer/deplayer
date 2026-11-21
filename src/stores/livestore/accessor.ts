import type { Store } from '@livestore/livestore'
import type { schema } from './schema'

export type LiveStore = Store<typeof schema>

let liveStoreInstance: LiveStore | null = null

/**
 * Get the LiveStore instance for imperative access (sagas, services).
 * Called inside StoreRegistryProvider → returns the reactive store.
 * Returns null during boot before the store is mounted.
 */
export const getLiveStoreInstance = (): LiveStore | null => liveStoreInstance

/**
 * Set the LiveStore instance after initialization.
 * Called once from App.tsx when useAppStore() resolves.
 */
export const setLiveStoreInstance = (store: LiveStore) => {
  liveStoreInstance = store
}
