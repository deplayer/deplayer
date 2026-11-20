import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AlbumPage, ScanStatus } from '../../../providers/IMusicProvider'
import { makeTestLibrary, toNormalized } from '../../../test-utils/library'
import type { LibraryClient } from '../../library/client'
import { idRow, num, queryRows, rowOf } from '../../library/rows'
import { idleAfterPage, isStreamingProvider, syncProvider, type StreamingProvider, type SyncPacing } from './ProviderSync'
import { useUIStore } from '../../uiStore'

const SCAN: ScanStatus = { scanning: false, count: 100, lastScan: '2026-07-17T00:00:00Z' }

const page = (ids: string[], nextCursor: number | null): AlbumPage => ({
  media: ids.map((id) => toNormalized({ id, title: id })),
  hasMore: nextCursor !== null,
  nextCursor,
})

const provider = (pages: AlbumPage[], scan: Partial<ScanStatus> = {}, failAt = -1) => {
  const streamAlbumsSince = vi.fn(async function* () {
    for (let i = 0; i < pages.length; i++) {
      if (i === failAt) throw new Error('provider crashed')
      yield pages[i]
    }
  })
  return {
    providerKey: 'test',
    search: vi.fn(),
    getScanStatus: vi.fn(async () => ({ ...SCAN, ...scan })),
    streamAlbumsSince,
  } as unknown as StreamingProvider & { streamAlbumsSince: typeof streamAlbumsSince }
}

const pacing = (): SyncPacing & { sleeps: number[] } => {
  let t = 0
  const sleeps: number[] = []
  return { sleeps, now: () => (t += 10), sleep: async (ms) => void sleeps.push(ms) }
}

const cursorOf = async (lib: LibraryClient) =>
  (await queryRows(lib, rowOf('cursor', { initialSyncCursor: num, initialSyncComplete: num }), 'SELECT initialSyncCursor, initialSyncComplete FROM sync_state'))[0]
const mediaIds = async (lib: LibraryClient) => (await queryRows(lib, idRow, 'SELECT id FROM media ORDER BY id')).map((r) => r.id)

let lib: LibraryClient
beforeEach(async () => {
  lib = await makeTestLibrary()
  useUIStore.getState().setSyncProgress({ active: false, added: 0, total: 0 })
})

describe('syncProvider', () => {
  it('skips a scanning server without writing anything', async () => {
    const p = provider([page(['a'], null)], { scanning: true })
    expect(await syncProvider(lib, 'subsonic', p, pacing())).toEqual({ status: 'skipped', reason: 'scanning' })
    expect(p.streamAlbumsSince).not.toHaveBeenCalled()
    expect(await mediaIds(lib)).toEqual([])
  })

  it('stores every page with its cursor, and marks the walk complete', async () => {
    const p = provider([page(['a', 'b'], 500), page(['c'], null)])
    expect(await syncProvider(lib, 'subsonic', p, pacing())).toEqual({ status: 'synced', pages: 2 })
    expect(await mediaIds(lib)).toEqual(['a', 'b', 'c'])
    expect(await cursorOf(lib)).toEqual({ initialSyncCursor: 0, initialSyncComplete: 1 })
  })

  it('a provider crash keeps the stored pages and resumes after them', async () => {
    const first = provider([page(['a'], 500), page(['b'], 1000)], {}, 1)
    expect(await syncProvider(lib, 'subsonic', first, pacing())).toEqual({ status: 'failed', pages: 1 })
    expect(await cursorOf(lib)).toEqual({ initialSyncCursor: 500, initialSyncComplete: 0 })

    const second = provider([page(['b'], null)])
    await syncProvider(lib, 'subsonic', second, pacing())
    expect(second.streamAlbumsSince).toHaveBeenCalledWith(null, { cursor: 500, pageSize: 500 })
    expect(await mediaIds(lib)).toEqual(['a', 'b'])
  })

  it('a completed sync resumes as a delta from the stored scan', async () => {
    await syncProvider(lib, 'subsonic', provider([page(['a'], null)]), pacing())
    const delta = provider([page([], null)], { lastScan: '2026-07-18T00:00:00Z' })
    await syncProvider(lib, 'subsonic', delta, pacing())
    expect(delta.streamAlbumsSince).toHaveBeenCalledWith(SCAN.lastScan, { cursor: 0, pageSize: 500 })
  })

  it('empty library resumes from null', async () => {
    const p = provider([page(['a'], null)])
    await syncProvider(lib, 'subsonic', p, pacing())
    await lib.reset()
    const again = provider([page(['a'], null)])
    await syncProvider(lib, 'subsonic', again, pacing())
    expect(again.streamAlbumsSince).toHaveBeenCalledWith(null, { cursor: null, pageSize: 500 })
  })

  it('a page write failure stops the walk without advancing the cursor', async () => {
    // The stream ends after one page with more to come: cursor 500, walk unfinished.
    await syncProvider(lib, 'subsonic', provider([page(['a'], 500)]), pacing())
    const failing: LibraryClient = { ...lib, write: async () => { throw new Error('disk full') } }
    expect((await syncProvider(failing, 'subsonic', provider([page(['b'], null)]), pacing())).status).toBe('failed')
    expect(await cursorOf(lib)).toEqual({ initialSyncCursor: 500, initialSyncComplete: 0 })
  })

  it('publishes progress per page and clears it at the end', async () => {
    const seen: number[] = []
    const unsubscribe = useUIStore.subscribe((s) => { if (s.syncProgress.active) seen.push(s.syncProgress.added) })
    await syncProvider(lib, 'subsonic', provider([page(['a', 'b'], 500), page(['c'], null)]), pacing())
    unsubscribe()
    expect(seen).toEqual([0, 2, 3])
    expect(useUIStore.getState().syncProgress.active).toBe(false)
  })

  it('idles between pages about twice as long as each page took', async () => {
    const p = pacing()
    await syncProvider(lib, 'subsonic', provider([page(['a'], 500), page(['b'], 1000), page(['c'], null)]), p)
    expect(p.sleeps).toEqual([20, 20])
  })

  it('caps the idle wait so a slow page cannot stall the sync', () => {
    expect(idleAfterPage(10_000)).toBe(2000)
  })
})

describe('isStreamingProvider', () => {
  it('accepts a provider with both capabilities', () => {
    expect(isStreamingProvider({ getScanStatus: vi.fn(), streamAlbumsSince: vi.fn() } as never)).toBe(true)
  })
  it('rejects a provider missing a capability', () => {
    expect(isStreamingProvider({ getScanStatus: vi.fn() } as never)).toBe(false)
  })
})
