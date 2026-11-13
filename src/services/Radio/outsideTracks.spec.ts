import { describe, it, expect, afterEach } from 'vitest'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { mediaEvents } from '../../stores/livestore/events/media'
import { favoriteEvents } from '../../stores/livestore/events/favorites'
import { tables } from '../../stores/livestore/schema'
import { readQueue, startRadioAction } from '../../stores/livestore/queue'
import { normalizeTrackTitle, pruneOutsideTracks, supersedeOutsideTracks } from './outsideTracks'

const track = (id: string, title: string, artist: string, outside: boolean) => ({
  id, title, artist: { id: artist.toLowerCase(), name: artist }, album: { id: `${id}-al`, name: `${id} album`, artistId: artist.toLowerCase() },
  type: 'audio', genres: [], outside, stream: { subsonic: { service: 'subsonic', uris: [{ uri: `https://octo.example/rest/stream.view?id=${id}` }] } },
})

describe('normalizeTrackTitle', () => {
  it('ignores case, punctuation and featured artists', () => {
    expect(normalizeTrackTitle('Take Care (feat. Rihanna)')).toBe(normalizeTrackTitle('take care'))
    expect(normalizeTrackTitle("Don't Stop  Me Now!")).toBe(normalizeTrackTitle('dont stop me now'))
  })
})

describe('supersedeOutsideTracks', () => {
  let store: TestLiveStore
  afterEach(() => store.shutdownPromise())

  it('replaces an acquired Outside track with its library copy everywhere', async () => {
    store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [track('seed', 'Seed', 'Lib', false), track('away', 'Take Care (feat. Rihanna)', 'Drake', true)] }))
    await startRadioAction(store, { kind: 'track', id: 'seed', label: 'Seed' }, ['seed', 'away'])
    store.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'away' }))
    store.commit(mediaEvents.mediaBulkAdded({ media: [track('owned', 'Take Care', 'drake', false)] }))

    expect(supersedeOutsideTracks(store)).toBe(1)

    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['seed', 'owned'])
    expect(q?.radio?.trackIds).toEqual(['seed', 'owned'])
    expect(store.query(tables.favorites.select('mediaId'))).toEqual(['owned'])
    expect(store.query(tables.media.select('id').where('id', '=', 'away'))).toEqual([])
  })

  it('leaves an Outside track alone when several library tracks could be its copy', async () => {
    store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [
      track('away', 'Intro', 'Band', true),
      track('lp1', 'Intro', 'Band', false),
      track('lp2', 'Intro', 'Band', false),
    ] }))
    expect(supersedeOutsideTracks(store)).toBe(0)
    expect(store.query(tables.media.select('id').where('id', '=', 'away'))).toEqual(['away'])
  })
})

describe('pruneOutsideTracks', () => {
  it('drops Outside tracks neither queued nor hearted', async () => {
    const store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [
      track('seed', 'Seed', 'Lib', false),
      track('queued', 'Q', 'X', true),
      track('hearted', 'H', 'Y', true),
      track('stale', 'S', 'Z', true),
    ] }))
    await startRadioAction(store, { kind: 'track', id: 'seed', label: 'Seed' }, ['seed', 'queued'])
    store.commit(favoriteEvents.mediaFavorited({ id: 'f1', mediaId: 'hearted' }))

    expect(pruneOutsideTracks(store)).toBe(1)
    expect(store.query(tables.media.select('id').orderBy('id', 'asc'))).toEqual(['hearted', 'queued', 'seed'])
    await store.shutdownPromise()
  })

  it('does not supersede the track that is playing right now', async () => {
    const store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [track('away', 'Song', 'Band', true)] }))
    await startRadioAction(store, { kind: 'track', id: 'away', label: 'Song' }, ['away'])
    store.commit(mediaEvents.mediaBulkAdded({ media: [track('owned', 'Song', 'Band', false)] }))
    expect(supersedeOutsideTracks(store)).toBe(0)
    expect((await readQueue(store))?.trackIds).toEqual(['away'])
    await store.shutdownPromise()
  })
})
