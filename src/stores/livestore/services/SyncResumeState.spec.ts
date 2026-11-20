import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { resumeFor, save } from './SyncResumeState'
import type { SyncResume } from './SyncResumeState'
import { syncEvents } from '../events/sync'
import { tables } from '../schema'
import { makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'

const SCAN = { scanning: false, count: 100, lastScan: '2026-07-01T00:00:00Z' }

const resume = (over: Partial<SyncResume> = {}): SyncResume => ({
  lastSyncTimestamp: '2026-07-01T00:00:00Z',
  lastKnownCount: 100,
  initialSyncCursor: 0,
  initialSyncComplete: true,
  cursorPageSize: 50,
  ...over,
})

let store: TestLiveStore

const seed = (id: string, over: Partial<SyncResume> = {}) =>
  store.commit(syncEvents.syncStateUpdatedV2({ id, ...resume(over) }))

const rowFor = (id: string) => store.query(tables.syncState.select().where('id', '=', id))[0]

beforeEach(async () => {
  store = await makeTestStore()
})

afterEach(async () => {
  await store.shutdownPromise()
})

describe('resumeFor', () => {
  it('returns null boundaries and writes nothing when no rows exist', async () => {
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: null, cursor: null })
    expect(rowFor('subsonic')).toBeUndefined()
  })

  it('resumes a completed sync as a delta from the stored scan', async () => {
    seed('subsonic')
    const decision = await resumeFor(store, 'subsonic', { ...SCAN, lastScan: '2026-07-02T00:00:00Z' }, 50)
    expect(decision).toEqual({ since: '2026-07-01T00:00:00Z', cursor: 0 })
  })

  it('continues an unfinished walk as a whole-library walk at its cursor', async () => {
    seed('subsonic', { initialSyncComplete: false, initialSyncCursor: 19000 })
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: null, cursor: 19000 })
  })

  it('adopts the legacy default row once, under the provider key', async () => {
    seed('default', { initialSyncCursor: 150, cursorPageSize: 0 })
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)

    expect(rowFor('subsonic')).toMatchObject({ initialSyncCursor: 150 })
    // Legacy rows have unknown geometry (0), so a positive cursor restarts the walk.
    expect(decision).toEqual({ since: '2026-07-01T00:00:00Z', cursor: null })
  })

  it('prefers the provider row over the legacy row', async () => {
    seed('subsonic', { initialSyncCursor: 200 })
    seed('default', { initialSyncCursor: 999 })
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: '2026-07-01T00:00:00Z', cursor: 200 })
  })

  it('resets the cursor but keeps since when cursor geometry changed', async () => {
    seed('subsonic', { initialSyncCursor: 200, cursorPageSize: 100 })
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: '2026-07-01T00:00:00Z', cursor: null })
  })

  it('resets both boundaries when the server row count dropped', async () => {
    seed('subsonic', { initialSyncCursor: 200 })
    const decision = await resumeFor(store, 'subsonic', { ...SCAN, count: 50 }, 50)
    expect(decision).toEqual({ since: null, cursor: null })
  })

  it('resets both boundaries when the server scan is older than the stored one', async () => {
    seed('subsonic', { lastSyncTimestamp: '2026-07-02T00:00:00Z' })
    const decision = await resumeFor(store, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: null, cursor: null })
  })

  it('degrades to null boundaries when the store cannot be read', async () => {
    const broken = { query: vi.fn(() => { throw new Error('db closed') }), commit: vi.fn() }
    const decision = await resumeFor(broken as never, 'subsonic', SCAN, 50)
    expect(decision).toEqual({ since: null, cursor: null })
    expect(broken.commit).not.toHaveBeenCalled()
  })
})

describe('save', () => {
  it('round-trips through resumeFor', async () => {
    await save(store, 'jellyfin', { scanStatus: SCAN, cursor: 42, complete: false, pageSize: 50 })
    expect(rowFor('jellyfin')).toMatchObject({
      lastSyncTimestamp: SCAN.lastScan,
      lastKnownCount: SCAN.count,
      initialSyncCursor: 42,
      initialSyncComplete: false,
      cursorPageSize: 50,
    })
    expect(await resumeFor(store, 'jellyfin', SCAN, 50)).toEqual({ since: null, cursor: 42 })
  })

  it('stores a finished walk as cursor 0', async () => {
    await save(store, 'jellyfin', { scanStatus: SCAN, cursor: null, complete: true, pageSize: 50 })
    expect(await resumeFor(store, 'jellyfin', SCAN, 50)).toEqual({ since: SCAN.lastScan, cursor: 0 })
  })
})
