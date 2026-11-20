import { createStorePromise } from '@livestore/livestore'
import { makePersistedAdapter } from '@livestore/adapter-web'
import LiveStoreSharedWorker from '@livestore/adapter-web/shared-worker?sharedworker'
import LegacyWorker from '../livestore/legacy/legacy.worker?worker'
import { schema as legacySchema } from '../livestore/legacy/schemaV9'
import { openAppStoreOnce, resolveLegacyStoreId, STORE_GENERATION } from '../livestore/store'
import { getLibrary } from '../library/instance'
import { migrateLegacyStore, type LegacyStore, type MigrationResult } from './migrateLegacyStore'
import { createLogger } from '../../utils/logger'

const logger = createLogger({ namespace: 'migration' })

export const MIGRATION_MARKER = 'deplayer-store-generation'

/**
 * LiveStore 0.4 keeps a store in the OPFS directory
 * `livestore-<storeId>@<liveStoreStorageFormatVersion>` (format 6, see
 * @livestore/adapter-web persisted-sqlite.js sanitizeOpfsDir).
 */
const legacyDirectory = (storeId: string) => `livestore-${storeId}@6`

const opfsRoot = () => navigator.storage.getDirectory()

const directoryExists = async (name: string) => {
  try {
    await (await opfsRoot()).getDirectoryHandle(name)
    return true
  } catch {
    return false
  }
}

const PERSIST_TIMEOUT_MS = 60_000

/**
 * Resolves once the store's leader has persisted every commit. Throws after
 * a minute so the app opens anyway; the marker stays unset and the next boot
 * retries (the import is idempotent).
 */
const persisted = async (store: { syncStatus(): { pendingCount: number } }) => {
  const deadline = Date.now() + PERSIST_TIMEOUT_MS
  while (store.syncStatus().pendingCount > 0) {
    if (Date.now() > deadline) throw new Error('Migration import was not persisted in time')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

let inFlight: Promise<MigrationResult | 'already-done'> | null = null

/**
 * Run the one-time generation-1 → library cache + generation-2 migration,
 * once per device. Single-flight within a tab (StrictMode mounts the gate
 * twice) and across tabs (Web Lock); the marker is written only after
 * success, so a failed run retries on the next boot.
 */
export function runMigrationOnce(): Promise<MigrationResult | 'already-done'> {
  inFlight ??= navigator.locks
    ? navigator.locks.request('deplayer-migration', migrate).then((result) => result)
    : migrate()
  return inFlight
}

const removeLegacyDirectory = async (dir: string) => {
  await (await opfsRoot()).removeEntry(dir, { recursive: true })
}

async function migrate(): Promise<MigrationResult | 'already-done'> {
  const legacyId = resolveLegacyStoreId()
  const dir = legacyDirectory(legacyId)
  if (localStorage.getItem(MIGRATION_MARKER) === String(STORE_GENERATION)) {
    // The legacy worker can keep its OPFS handles until the page goes away,
    // so deleting right after the copy may fail; retry while nothing has it open.
    if (await directoryExists(dir)) await removeLegacyDirectory(dir).catch((error: unknown) => logger.warn('Legacy store still in use', error))
    return 'already-done'
  }
  const result = await migrateLegacyStore({
    library: getLibrary(),
    async openLegacy() {
      if (!(await directoryExists(dir))) return null
      const adapter = makePersistedAdapter({ storage: { type: 'opfs' }, worker: LegacyWorker, sharedWorker: LiveStoreSharedWorker })
      return createStorePromise({ storeId: legacyId, schema: legacySchema, adapter }) as Promise<LegacyStore>
    },
    openG2: openAppStoreOnce,
    // Persist, then release: AppStoreProvider opens the same id next.
    async closeG2(g2) {
      const store = g2 as Awaited<ReturnType<typeof openAppStoreOnce>>
      await persisted(store)
      await store.shutdownPromise()
    },
    async discardLegacy(legacy) {
      await legacy.shutdownPromise()
      await removeLegacyDirectory(dir).catch((error: unknown) => logger.warn('Legacy store still in use; deleting on next boot', error))
    },
  })
  localStorage.setItem(MIGRATION_MARKER, String(STORE_GENERATION))
  return result
}
