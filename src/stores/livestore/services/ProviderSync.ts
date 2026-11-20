import type {
  AlbumPage,
  IMusicProvider,
  ScanStatus,
} from '../../../providers/IMusicProvider'
import type { LibraryClient } from '../../library/client'
import { resumeFor } from '../../library/syncResume'
import { applySyncPage } from '../../library/writer'
import { useUIStore } from '../../uiStore'
import { createLogger } from '../../../utils/logger'

const logger = createLogger({ namespace: 'ProviderSync' })

// SYNC_PAGE_SIZE is the page geometry streamed AND persisted: resumeFor reads
// it to validate a stored cursor, and every page writes it back. A change here
// invalidates stored cursors (resumeFor restarts the walk) instead of silently
// skipping songs. Subsonic's first sync pages songs (search3), so 500 means
// 500 songs per request; a delta sync lists up to 500 albums.
const SYNC_PAGE_SIZE = 500

/**
 * Pacing keeps the main thread free during a sync: after each page the sync
 * idles about twice as long as the page's work took. The writes run in the
 * library worker, so the work is mostly fetch, JSON and the drift read.
 */
const MAX_IDLE_MS = 2000

export interface SyncPacing {
  now(): number
  sleep(ms: number): Promise<void>
}

const realPacing: SyncPacing = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/** Idle time after a page whose commit took `workMs`. */
export const idleAfterPage = (workMs: number): number => Math.min(MAX_IDLE_MS, Math.round(workMs * 2))

/** A Provider that supports incremental streaming sync. */
export interface StreamingProvider extends IMusicProvider {
  getScanStatus: () => Promise<ScanStatus>
  streamAlbumsSince: (
    since: string | null,
    opts?: { cursor?: number | null; pageSize?: number },
  ) => AsyncGenerator<AlbumPage, void, void>
}

/** True when a Provider supports incremental streaming sync. */
export function isStreamingProvider(
  provider: Partial<StreamingProvider>,
): provider is StreamingProvider {
  return Boolean(provider.getScanStatus && provider.streamAlbumsSince)
}

export type ProviderSyncResult =
  | { status: 'skipped'; reason: 'scanning' }
  | { status: 'synced'; pages: number }
  | { status: 'failed'; pages: number }

/**
 * Run one streaming sync cycle for a single Provider into the Library cache.
 *
 * Each page and its resume cursor are written in one library transaction
 * (applySyncPage), so the cursor never runs ahead of its rows: a reload at
 * any moment resumes at the first page not yet stored.
 *
 * `providerKey` is the settings record key — unique per configured instance —
 * and is what we persist in the resume state.
 *
 * Errors (scan status, provider crash mid-stream, failed write) are caught
 * and logged; the call resolves with `{ status: 'failed' }` so a single bad
 * Provider never aborts the whole sync.
 */
export async function syncProvider(
  lib: LibraryClient,
  providerKey: string,
  provider: StreamingProvider,
  pacing: SyncPacing = realPacing,
): Promise<ProviderSyncResult> {
  let pages = 0
  try {
    const scanStatus = await provider.getScanStatus()
    if (scanStatus.scanning) {
      logger.debug(`Server ${providerKey} is scanning, skipping this cycle`)
      return { status: 'skipped', reason: 'scanning' }
    }

    const { since, cursor } = await resumeFor(lib, providerKey, scanStatus, SYNC_PAGE_SIZE)

    // Progress telemetry for the Topbar indicator.
    useUIStore.getState().setSyncProgress({ active: true, added: 0, total: scanStatus.count })

    const stream = provider.streamAlbumsSince(since, { cursor, pageSize: SYNC_PAGE_SIZE })
    let added = 0
    for (;;) {
      const next = await stream.next()
      if (next.done) break
      const page = next.value

      const workStart = pacing.now()
      const complete = !page.hasMore
      await applySyncPage(lib, page.media, {
        providerKey,
        scanStatus,
        cursor: page.nextCursor,
        complete,
        pageSize: SYNC_PAGE_SIZE,
      })
      const workMs = pacing.now() - workStart
      pages++
      added += page.media.length
      useUIStore.getState().setSyncProgress({ active: true, added, total: scanStatus.count })

      if (complete) break
      await pacing.sleep(idleAfterPage(workMs))
    }

    logger.debug(`Sync complete for ${provider.providerKey}`)
    return { status: 'synced', pages }
  } catch (error) {
    logger.error(`Provider sync failed (${provider.providerKey})`, error)
    return { status: 'failed', pages }
  } finally {
    useUIStore.getState().setSyncProgress({ active: false, added: 0, total: 0 })
  }
}
