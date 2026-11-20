import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { makeTestLibrary, storeLibraryMedia, type TestTrack } from '../../test-utils/library'
import type { LibraryClient } from '../../stores/library/client'
import { idRow, queryRows } from '../../stores/library/rows'
import { favoriteEvents } from '../../stores/livestore/events/favorites'
import { tables } from '../../stores/livestore/schema'
import { readQueue, startRadioAction } from '../../stores/livestore/queue'
import { normalizeTrackTitle, pruneOutsideTracks, supersedeOutsideTracks } from './outsideTracks'

const track = (id: string, title: string, artist: string, outside: boolean): TestTrack => ({
  id, title, outside,
  artist: { id: artist.toLowerCase(), name: artist },
  album: { id: `${id}-al`, name: `${id} album` },
  stream: { subsonic: { service: 'subsonic', uris: [{ uri: `https://octo.example/rest/stream.view?id=${id}` }] } },
})

const libIds = async (lib: LibraryClient) => (await queryRows(lib, idRow, 'SELECT id FROM media ORDER BY id')).map((r) => r.id)

let store: TestLiveStore
let lib: LibraryClient
beforeEach(async () => {
  store = await makeTestStore()
  lib = await makeTestLibrary()
})
afterEach(() => store.shutdownPromise())

describe('normalizeTrackTitle', () => {
  it('ignores case, punctuation and featured artists', () => {
    expect(normalizeTrackTitle('Take Care (feat. Rihanna)')).toBe(normalizeTrackTitle('take care'))
    expect(normalizeTrackTitle("Don't Stop  Me Now!")).toBe(normalizeTrackTitle('dont stop me now'))
  })
})

describe('supersedeOutsideTracks', () => {
  it('replaces an acquired Outside track with its library copy everywhere', async () => {
    await storeLibraryMedia(lib, [track('seed', 'Seed', 'Lib', false), track('away', 'Take Care (feat. Rihanna)', 'Drake', true)])
    await startRadioAction(store, { kind: 'track', id: 'seed', label: 'Seed' }, ['seed', 'away'])
    store.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'away' }))
    await storeLibraryMedia(lib, [track('owned', 'Take Care', 'drake', false)])

    expect(await supersedeOutsideTracks(store, lib)).toBe(1)

    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['seed', 'owned'])
    expect(q?.radio?.trackIds).toEqual(['seed', 'owned'])
    expect(store.query(tables.favorites.select('mediaId'))).toEqual(['owned'])
    expect(await libIds(lib)).toEqual(['owned', 'seed'])
  })

  it('leaves an Outside track alone when several library tracks could be its copy', async () => {
    await storeLibraryMedia(lib, [track('away', 'Intro', 'Band', true), track('lp1', 'Intro', 'Band', false), track('lp2', 'Intro', 'Band', false)])
    expect(await supersedeOutsideTracks(store, lib)).toBe(0)
    expect(await libIds(lib)).toContain('away')
  })

  it('does not supersede the track that is playing right now', async () => {
    await storeLibraryMedia(lib, [track('away', 'Song', 'Band', true)])
    await startRadioAction(store, { kind: 'track', id: 'away', label: 'Song' }, ['away'])
    await storeLibraryMedia(lib, [track('owned', 'Song', 'Band', false)])
    expect(await supersedeOutsideTracks(store, lib)).toBe(0)
    expect((await readQueue(store))?.trackIds).toEqual(['away'])
  })
})

describe('pruneOutsideTracks', () => {
  it('drops Outside tracks neither queued nor hearted', async () => {
    await storeLibraryMedia(lib, [
      track('seed', 'Seed', 'Lib', false),
      track('queued', 'Q', 'X', true),
      track('hearted', 'H', 'Y', true),
      track('stale', 'S', 'Z', true),
    ])
    await startRadioAction(store, { kind: 'track', id: 'seed', label: 'Seed' }, ['seed', 'queued'])
    store.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'hearted' }))

    expect(await pruneOutsideTracks(store, lib)).toBe(1)
    expect(await libIds(lib)).toEqual(['hearted', 'queued', 'seed'])
  })
})
