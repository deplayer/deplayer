import { describe, it, expect, afterEach } from 'vitest'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { events, tables } from './schema'
import { favoriteEvents } from './events/favorites'
import { readQueue, startRadioAction } from './queue'

let store: TestLiveStore
afterEach(() => store.shutdownPromise())

describe('v1.OutsideTrackSupersededUser', () => {
  it('OutsideTrackSupersededUser moves queue places and the heart', async () => {
    store = await makeTestStore()
    await startRadioAction(store, { kind: 'track', id: 'seed', label: 'Seed' }, ['seed', 'away'])
    store.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'away' }))
    store.commit(events.outsideTrackSupersededUser({ outsideId: 'away', libraryId: 'owned' }))
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['seed', 'owned'])
    expect(q?.radio?.trackIds).toEqual(['seed', 'owned'])
    expect(store.query(tables.favorites.select('mediaId'))).toEqual(['owned'])
  })
})

describe('v1.UserDataImported', () => {
  it('UserDataImported restores every user table', async () => {
    store = await makeTestStore()
    const now = 1
    store.commit(events.userDataImported({
      settings: [{ id: 'default', settings: { providers: { subsonic: { enabled: true } } }, createdAt: now, updatedAt: now }],
      playlists: [{ id: 'p1', name: 'Mix', shuffle: false, repeat: false, createdAt: now, updatedAt: now }],
      playlistItems: [{ id: 'p1:0', playlistId: 'p1', position: 0, trackId: 't1' }],
      favorites: [{ id: 'f1', mediaId: 't1', createdAt: now }],
      smartPlaylists: [{ id: 's1', name: 'Rock', filters: { genres: ['Rock'], types: [], artists: [], providers: [] }, createdAt: now }],
      lyrics: [{ id: 'l1', mediaId: 't1', lyricsText: 'la', source: null, createdAt: now, updatedAt: now }],
      playbackHistory: [{ id: 'h1', mediaId: 't1', playedAt: now }],
      queue: [],
      queueItems: [],
    }))
    expect(store.query(tables.playlistItems.select('trackId'))).toEqual(['t1'])
    expect(store.query(tables.favorites.select('mediaId'))).toEqual(['t1'])
    expect(store.query(tables.smartPlaylists.select('name'))).toEqual(['Rock'])
    expect(store.query(tables.lyrics.select('lyricsText'))).toEqual(['la'])
    expect(store.query(tables.playbackHistory.select('mediaId'))).toEqual(['t1'])
    expect(store.query(tables.settings.select('id'))).toEqual(['default'])
    expect(store.query(tables.playlists.select('name'))).toEqual(['Mix'])
  })
})
