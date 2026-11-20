import type { LiveStore } from '../accessor'
import type {
  AlbumPage,
  IMusicProvider,
  ScanStatus,
} from '../../../providers/IMusicProvider'
import { batchedMediaCommitter } from './BatchedMediaCommitter'
import { resumeFor, save } from './SyncResumeState'
import { useUIStore } from '../../uiStore'
import { createLogger } from '../../../utils/logger'

const logger = createLogger({ namespace: 'ProviderSync' })

// ---------------------------------------------------------------------------
// Page policy — owned here, not by the calling saga.
//
// SYNC_PAGE_SIZE is the page geometry streamed AND persisted: resumeFor reads
// it to validate a stored cursor, and save writes it back. Because the same
// constant feeds both, the invariant "the page size that produced a stored
// cursor is the one we page with" is enforced structurally — a change here
// invalidates stored cursors (resumeFor restarts the walk) instead of silently
// skipping albums.
//
// There is no page cap: a sync session streams to completion. The heavy work
// already runs off the main thread (LiveStore leader worker) and the
// committer yields between chunks, so a large library can't stall the UI;
// per-page resume saves keep crash recovery intact.
// ---------------------------------------------------------------------------
// Subsonic's first sync pages songs (search3), so 500 means 500 songs per
// request; a delta sync lists up to 500 albums. Changing it from 50 makes
// resumeFor restart walks saved with the old album-offset cursors.
const SYNC_PAGE_SIZE = 500

// Progress publishes and the reactive refresh runs per page. Both are cheap
// since the collection window became a snapshot: a manualRefresh tick only
// re-runs the subscribed aggregates (live counts, favorites, queue), not the
// collection rows — so data visibility tracks every page without thrash.

/**
 * Pacing keeps the UI responsive during a sync. Every committed page is also
 * materialized by LiveStore on the main thread, so a fast provider (search3
 * pages of 500 songs) would otherwise keep the main thread busy for the whole
 * sync (measured: Home at 8 fps). After each page the sync idles about twice
 * as long as the commit took (~1/3 of the main thread), and live queries
 * refresh at most every REFRESH_INTERVAL_MS.
 */
const REFRESH_INTERVAL_MS = 2000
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

/**
 * Most events the session may hold that the leader worker has not persisted
 * yet (one page is ~11 events: 10 media chunks plus the resume save).
 *
 * Commits are optimistic: the session applies them at once and pushes them
 * to the leader, which writes them to OPFS. When the leader is slower than
 * the sync (Firefox fsyncs every OPFS flush; PushToLeader batches took
 * 3–15 s), pages pile up unpersisted and a reload drops them, so every visit
 * re-synced the same songs. Draining after every page costs one leader round
 * trip per page (~10 s in Firefox); a small backlog keeps the leader's
 * batches large while bounding the loss on reload to a few pages.
 */
const MAX_UNPERSISTED_EVENTS = 55
const LEADER_POLL_MS = 200

/**
 * Waits until the session holds at most `maxPending` unpersisted events.
 * Polls `syncStatus()`: in Firefox `subscribeSyncStatus` stopped delivering
 * updates mid-sync (pending fell from 58 to 0 with no callback), which
 * stalled the walk for good.
 */
const leaderCaughtUp = async (liveStore: LiveStore, maxPending: number, pacing: SyncPacing): Promise<void> => {
  while (liveStore.syncStatus().pendingCount > maxPending) await pacing.sleep(LEADER_POLL_MS)
}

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
 * Run one streaming sync cycle for a single Provider.
 *
 * Owns the whole per-provider policy the sync saga used to inline:
 * scan-status gate, resume decision, and the page loop (commit with
 * `skipRefresh`, per-page resume save) streaming to completion.
 *
 * `providerKey` is the settings record key — unique per configured instance —
 * and is what we persist in the resume state. The Provider's own
 * `providerKey` is display-only (and may collide across instances), so it is
 * used only in log messages.
 *
 * Commit contract (deferred mode): pages are added/flushed with
 * `skipRefresh`. Every page publishes progress telemetry to `useUIStore`
 * and performs a `refresh('SyncProvider.progress')` — cheap since the
 * collection window became a snapshot, a tick only re-runs subscribed
 * aggregates (live counts, favorites, queue). The caller still owns the
 * single final `refresh` after all providers complete.
 * A page whose flush fails is NOT advanced in the resume state — the
 * rejection propagates out of add/flush before the per-page save, so the next
 * session resumes at that page.
 *
 * Errors (scan status, resume read, provider crash mid-stream, flush failure)
 * are caught and logged; the method resolves with `{ status: 'failed' }` so a
 * single bad Provider never aborts the whole sync.
 */
export async function syncProvider(
  liveStore: LiveStore,
  providerKey: string,
  provider: StreamingProvider,
  pacing: SyncPacing = realPacing,
): Promise<ProviderSyncResult> {
  batchedMediaCommitter.setStore(liveStore)

  let scanStatus: ScanStatus
  try {
    scanStatus = await provider.getScanStatus()
    if (scanStatus.scanning) {
      logger.debug(`Server ${providerKey} is scanning, skipping this cycle`)
      return { status: 'skipped', reason: 'scanning' }
    }

    const { since, cursor } = await resumeFor(
      liveStore,
      providerKey,
      scanStatus,
      SYNC_PAGE_SIZE,
    )

    // Progress telemetry for the Topbar indicator: determinate when the
    // server scan exposes a total (denominator), indeterminate otherwise.
    useUIStore.getState().setSyncProgress({
      active: true,
      added: 0,
      total: scanStatus.count,
    })

    const stream = provider.streamAlbumsSince(since, {
      cursor,
      pageSize: SYNC_PAGE_SIZE,
    })
    let pages = 0
    let added = 0
    let nextCursor: number | null = cursor
    let complete = false
    let lastRefresh = -Infinity

    for (;;) {
      const next = await stream.next()
      if (next.done) {
        complete = true
        break
      }
      const page = next.value

      const workStart = pacing.now()
      if (page.media.length > 0) {
        await batchedMediaCommitter.add(page.media, { skipRefresh: true })
        await batchedMediaCommitter.flush({ skipRefresh: true })
      }
      const workMs = pacing.now() - workStart
      nextCursor = page.nextCursor
      complete = !page.hasMore
      pages++
      added += page.media.length

      await save(liveStore, providerKey, {
        scanStatus,
        cursor: nextCursor,
        complete,
        pageSize: SYNC_PAGE_SIZE,
      })
      // The last page drains fully: "synced" means persisted.
      await leaderCaughtUp(liveStore, complete ? 0 : MAX_UNPERSISTED_EVENTS, pacing)

      // Per-page progress publish (cheap): the page above is committed and
      // its cursor saved; the leader holds at most a few pages unpersisted.
      useUIStore.getState().setSyncProgress({
        active: true,
        added,
        total: scanStatus.count,
      })

      // Per-page reactive refresh: with the collection window unsubscribed,
      // a tick only re-runs the cheap aggregates (live count, favorites,
      // queue), so freshly committed pages become visible immediately.
      // Fire-and-forget on purpose: refresh() awaits the browser's idle
      // callback, and serializing that wait with page consumption would let
      // a busy main thread throttle sync throughput. refreshPending
      // coalesces overlapping calls; the saga's final refresh closes out.
      if (pacing.now() - lastRefresh >= REFRESH_INTERVAL_MS) {
        lastRefresh = pacing.now()
        void batchedMediaCommitter.refresh('SyncProvider.progress')
      }

      if (complete) break
      await pacing.sleep(idleAfterPage(workMs))
    }

    logger.debug(`Sync complete for ${provider.providerKey}`)
    return { status: 'synced', pages }
  } catch (error) {
    logger.error(`Provider sync failed (${provider.providerKey})`, error)
    return { status: 'failed', pages: 0 }
  } finally {
    useUIStore.getState().setSyncProgress({ active: false, added: 0, total: 0 })
  }
}
