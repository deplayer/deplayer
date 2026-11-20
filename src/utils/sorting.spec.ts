import { describe, it, expect } from 'vitest'
import { sortByPlayCount, topSongsByPlayCount } from './sorting'
import type { MediaRow } from '../types/media'

const row = (id: string, playCount: number): MediaRow => ({
  id,
  title: id,
  artistId: 'a',
  albumId: 'al',
  artistName: 'Artist',
  albumName: 'Album',
  type: 'audio',
  duration: 1000,
  playCount,
  track: null,
  discNumber: null,
  stream: {},
  cover: null,
  genres: [],
  externalId: null,
  shareUrl: null,
  filePath: null,
  genresFlat: '',
  providersFlat: '',
  outside: false
})

describe('sortByPlayCount', () => {
  it('orders higher play counts first', () => {
    const rows = { a: row('a', 2), b: row('b', 10) }
    expect(sortByPlayCount('a', 'b', rows)).toBe(1)
    expect(sortByPlayCount('b', 'a', rows)).toBe(-1)
  })

  it('is deterministic on ties', () => {
    const rows = { a: row('a', 5), b: row('b', 5) }
    expect(sortByPlayCount('a', 'b', rows)).toBe(-1)
    expect(sortByPlayCount('b', 'a', rows)).toBe(1)
  })

  it('returns 0 when either row is missing', () => {
    const rows = { a: row('a', 5) }
    expect(sortByPlayCount('a', 'missing', rows)).toBe(0)
  })
})

describe('topSongsByPlayCount', () => {
  const rows = {
    a: row('a', 1),
    b: row('b', 30),
    c: row('c', 10),
    d: row('d', 30)
  }

  it('returns the top-N rows ordered by play count', () => {
    const top = topSongsByPlayCount(['a', 'b', 'c'], rows, 2)
    expect(top.map((r) => r.id)).toEqual(['b', 'c'])
  })

  it('breaks ties deterministically by id', () => {
    const top = topSongsByPlayCount(['d', 'b'], rows, 2)
    expect(top.map((r) => r.id)).toEqual(['b', 'd'])
  })

  it('does not mutate the incoming id array', () => {
    const ids = ['a', 'c', 'b']
    topSongsByPlayCount(ids, rows, 3)
    expect(ids).toEqual(['a', 'c', 'b'])
  })

  it('skips ids without a row and clamps the limit', () => {
    expect(topSongsByPlayCount(['a', 'ghost', 'b'], rows, 0)).toEqual([])
    expect(topSongsByPlayCount(['ghost'], rows, 5)).toEqual([])
  })
})
