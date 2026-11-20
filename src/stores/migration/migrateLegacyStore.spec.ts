import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { makeAdapter } from '@livestore/adapter-node'
import { createStorePromise } from '@livestore/livestore'
import { schema as legacySchema } from '../livestore/legacy/schemaV9'
import { mediaEvents as legacyMediaEvents } from '../livestore/legacy/mediaEventsV9'
import { syncEvents as legacySyncEvents } from '../livestore/legacy/syncEventsV9'
import { favoriteEvents } from '../livestore/events/favorites'
import { playlistEvents } from '../livestore/events/playlist'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { makeTestLibrary } from '../../test-utils/library'
import type { LibraryClient } from '../library/client'
import { events, tables } from '../livestore/schema'
import { migrateLegacyStore, type LegacyStore, type MigrationDeps } from './migrateLegacyStore'

let n = 0
const makeLegacy = (): Promise<LegacyStore> =>
  createStorePromise({ schema: legacySchema, adapter: makeAdapter({ storage: { type: 'in-memory' } }), storeId: `legacy-${++n}` })

const item = (id: string) => ({
  id, title: id, artist: { id: 'a1', name: 'Artist' }, album: { id: 'al1', name: 'Album', artistId: 'a1' },
  type: 'audio', stream: { subsonic: { service: 'subsonic', uris: [] } }, genres: ['Rock'],
})

const seedLegacy = async () => {
  const legacy = await makeLegacy()
  legacy.commit(legacyMediaEvents.mediaBulkAdded({ media: [item('m1'), item('m2')] }))
  legacy.commit(legacySyncEvents.syncStateUpdatedV2({
    id: 'subsonic', lastSyncTimestamp: '2026-11-20T00:00:00Z', lastKnownCount: 2, initialSyncCursor: 0, initialSyncComplete: true, cursorPageSize: 500,
  }))
  legacy.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'm1' }))
  legacy.commit(playlistEvents.playlistCreated({ id: 'p1', name: 'Mix' }))
  legacy.commit(legacyMediaEvents.mediaPlayed({ id: 'm2' }))
  return legacy
}

let g2: TestLiveStore
let lib: LibraryClient
beforeEach(async () => {
  g2 = await makeTestStore()
  lib = await makeTestLibrary()
})
afterEach(() => g2.shutdownPromise())

const deps = (legacy: LegacyStore | null, over: Partial<MigrationDeps> = {}): MigrationDeps => ({
  library: lib,
  openLegacy: async () => legacy,
  openG2: async () => g2,
  discardLegacy: vi.fn(async (store: LegacyStore) => { await store.shutdownPromise() }),
  ...over,
})

describe('migrateLegacyStore', () => {
  it('copies user tables and media rows', async () => {
    const d = deps(await seedLegacy())
    expect(await migrateLegacyStore(d)).toBe('migrated')
    expect(await lib.query('SELECT id FROM media ORDER BY id')).toEqual([{ id: 'm1' }, { id: 'm2' }])
    expect(await lib.query('SELECT genre FROM media_genres WHERE mediaId = ?', ['m1'])).toEqual([{ genre: 'Rock' }])
    expect(await lib.query('SELECT initialSyncComplete, cursorPageSize FROM sync_state')).toEqual([{ initialSyncComplete: 1, cursorPageSize: 500 }])
    expect(g2.query(tables.favorites.select('mediaId'))).toEqual(['m1'])
    expect(g2.query(tables.playlists.select('name'))).toEqual(['Mix'])
    expect(g2.query(tables.playbackHistory.select('mediaId'))).toEqual(['m2'])
    expect(d.discardLegacy).toHaveBeenCalledTimes(1)
  })

  it('rerun after an interrupted import yields one copy', async () => {
    // First run imported, then died before discarding the legacy store.
    const first = await seedLegacy()
    await migrateLegacyStore(deps(first, { discardLegacy: async () => undefined }))
    expect(await migrateLegacyStore(deps(first))).toBe('migrated')
    expect(g2.query(tables.favorites.select('mediaId'))).toEqual(['m1'])
    expect(g2.query(tables.playbackHistory.select('mediaId'))).toEqual(['m2'])
    expect(await lib.query('SELECT count(*) AS n FROM media')).toEqual([{ n: 2 }])
  })

  it('legacy settings replace defaults an earlier failed boot wrote', async () => {
    g2.commit(events.settingsUpdated({ id: 'default', settings: { providers: {}, app: {} } }))
    const legacy = await seedLegacy()
    legacy.commit(events.settingsUpdated({ id: 'default', settings: { providers: { subsonic: { enabled: true } }, app: {} } }))
    await migrateLegacyStore(deps(legacy))
    const [row] = g2.query(tables.settings.select('settings'))
    expect(Object.keys(row?.providers ?? {})).toEqual(['subsonic'])
  })

  it('no legacy store returns nothing-to-migrate', async () => {
    const d = deps(null)
    expect(await migrateLegacyStore(d)).toBe('nothing-to-migrate')
    expect(d.discardLegacy).not.toHaveBeenCalled()
  })
})
