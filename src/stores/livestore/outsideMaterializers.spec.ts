import { describe, it, expect } from 'vitest'
import { makeTestStore } from '../../test-utils/liveStore'
import { mediaEvents } from './events/media'
import { tables } from './schema'

const item = (id: string, outside: boolean, artist = 'Away Artist') => ({
  id,
  title: id,
  artist: { id: artist.toLowerCase().replace(/ /g, '-'), name: artist },
  album: { id: `${artist}-album`, name: 'Album', artistId: artist.toLowerCase().replace(/ /g, '-'), thumbnailUrl: 'https://img/cover.jpg', year: 2001 },
  type: 'audio',
  stream: {},
  genres: ['Shoegaze'],
  outside,
})

describe('Outside track materialization', () => {
  it('an Outside track creates no artist, album or genre rows', async () => {
    const store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [item('away', true)] }))
    expect(store.query(tables.artists.select())).toHaveLength(0)
    expect(store.query(tables.albums.select())).toHaveLength(0)
    expect(store.query(tables.mediaGenres.select())).toHaveLength(0)
    expect(store.query(tables.media.select())).toHaveLength(1)
    await store.shutdownPromise()
  })

  it('a library copy over an Outside row creates its artist, album and genres', async () => {
    const store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [item('song', true)] }))
    store.commit(mediaEvents.mediaBulkUpdated({ media: [item('song', false)] }))
    expect(store.query(tables.artists.select())).toHaveLength(1)
    expect(store.query(tables.albums.select('thumbnailUrl', 'year'))).toEqual([{ thumbnailUrl: 'https://img/cover.jpg', year: 2001 }])
    expect(store.query(tables.mediaGenres.select())).toHaveLength(1)
    expect(store.query(tables.media.select())[0].outside).toBe(false)
    await store.shutdownPromise()
  })
})

describe('single-track add over an Outside row', () => {
  it('a library add with the same id clears the outside flag and derives its rows', async () => {
    const store = await makeTestStore()
    store.commit(mediaEvents.mediaBulkAdded({ media: [item('song', true)] }))
    const { id, title, artist, album, type, stream, genres } = item('song', false)
    store.commit(mediaEvents.mediaAdded({ id, title, artist, album, type, stream, genres }))
    expect(store.query(tables.media.select())[0].outside).toBe(false)
    expect(store.query(tables.artists.select())).toHaveLength(1)
    await store.shutdownPromise()
  })
})
