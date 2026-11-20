import { describe, it, expect } from 'vitest'
import { mediaFromCells, type MediaCells } from './transformMedia'

const cells = (over: Partial<MediaCells> = {}): MediaCells => ({
  id: 'm1', title: 'Song', artistId: 'a1', albumId: 'al1', type: 'audio',
  duration: 200000, track: 3, discNumber: null,
  stream: JSON.stringify({ subsonic: { service: 'subsonic', uris: [{ uri: 'http://x/1' }] } }),
  cover: JSON.stringify({ thumbnailUrl: 'http://t', fullUrl: 'http://f' }),
  externalId: null, shareUrl: null, filePath: null,
  artistName: 'Artist', albumName: 'Album', genresFlat: 'rock,punk', providersFlat: 'subsonic',
  outside: false, createdAt: 0, updatedAt: 0,
  ...over,
})

describe('mediaFromCells', () => {
  it('parses the JSON columns and derives genres', () => {
    const row = mediaFromCells(cells())
    expect(row.stream).toEqual({ subsonic: { service: 'subsonic', uris: [{ uri: 'http://x/1' }] } })
    expect(row.cover).toEqual({ thumbnailUrl: 'http://t', fullUrl: 'http://f' })
    expect(row.genres).toEqual(['rock', 'punk'])
    expect(row.playCount).toBe(0)
  })

  it('reads an unknown (NULL) duration as 0', () => {
    expect(mediaFromCells(cells({ duration: null })).duration).toBe(0)
  })

  it('drops malformed stream entries and keeps valid ones', () => {
    const stream = JSON.stringify({
      ok: { service: 'subsonic', uris: [{ uri: 'http://ok' }] },
      noUris: { service: 'x' },
      badUri: { service: 'y', uris: [{ uri: 42 }] },
    })
    expect(mediaFromCells(cells({ stream })).stream).toEqual({ ok: { service: 'subsonic', uris: [{ uri: 'http://ok' }] } })
  })

  it('reads unparseable JSON as no stream and no cover', () => {
    const row = mediaFromCells(cells({ stream: 'not-json', cover: 'broken' }))
    expect(row.stream).toEqual({})
    expect(row.cover).toBeNull()
  })

  it('reads a cover missing a url as no cover', () => {
    expect(mediaFromCells(cells({ cover: JSON.stringify({ thumbnailUrl: 'http://t' }) })).cover).toBeNull()
  })
})
