import { describe, it, expect, vi } from 'vitest'
import { fetchRadioBatch, localRadioCandidates, commitRadioMedia, type RadioDeps } from './RadioService'
import { makeTestLibrary, storeLibraryMedia, type TestTrack } from '../../test-utils/library'
import type { LibraryClient } from '../../stores/library/client'
import { normalizeMedia } from '../../utils/normalizeMedia'
import { createTestMedia } from '../../test-utils/factories'
import { must } from '../../test-utils/must'

const song = (title: string, artist: string, outside = false) =>
  normalizeMedia({ title, artistName: artist, albumName: `${artist} LP`, genres: ['Rock'], outside, stream: {} })

const deps = (overrides: Partial<RadioDeps>): RadioDeps => ({
  similarFromServer: vi.fn().mockResolvedValue(null),
  commitMedia: vi.fn().mockResolvedValue(undefined),
  localCandidates: vi.fn().mockResolvedValue(['local1', 'local2']),
  ...overrides,
})

describe('fetchRadioBatch', () => {
  const anchor = createTestMedia({ id: 'anchor' })

  it('uses the server radio: commits its tracks and returns the unused ones', async () => {
    const server = [song('One', 'X'), song('Two', 'Y', true), song('Three', 'Z')]
    const [one, two, three] = server
    const d = deps({ similarFromServer: vi.fn().mockResolvedValue(server) })
    const ids = await fetchRadioBatch(d, anchor, new Set([must(one).media.id]), 10)
    expect(ids).toEqual([must(two).media.id, must(three).media.id])
    expect(d.commitMedia).toHaveBeenCalledWith([two, three])
    expect(d.localCandidates).not.toHaveBeenCalled()
  })

  it('falls back to the library when the server radio fails', async () => {
    const d = deps({ similarFromServer: vi.fn().mockRejectedValue(new Error('down')) })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await fetchRadioBatch(d, anchor, new Set(), 10)).toEqual(['local1', 'local2'])
  })

  it('falls back to the library when the server offers no radio', async () => {
    expect(await fetchRadioBatch(deps({}), anchor, new Set(), 10)).toEqual(['local1', 'local2'])
  })

  it('falls back to the library when every server suggestion was already played', async () => {
    const one = song('One', 'X')
    const d = deps({ similarFromServer: vi.fn().mockResolvedValue([one]) })
    expect(await fetchRadioBatch(d, anchor, new Set([one.media.id]), 10)).toEqual(['local1', 'local2'])
  })

  it('never returns more than asked for', async () => {
    const server = ['a', 'b', 'c', 'd'].map((t) => song(t, t))
    const d = deps({ similarFromServer: vi.fn().mockResolvedValue(server) })
    expect(await fetchRadioBatch(d, anchor, new Set(), 2)).toHaveLength(2)
  })
})

describe('library radio candidates', () => {
  let lib: LibraryClient

  const add = (id: string, artist: string, genres: string[], outside = false): TestTrack => ({
    id, title: id, artist: { id: artist, name: artist }, album: { id: `${artist}-lp`, name: 'LP' }, genres, outside,
  })

  const seeded = async () => {
    lib = await makeTestLibrary()
    await storeLibraryMedia(lib, [
      add('anchor', 'A', ['Rock']),
      add('b1', 'B', ['Rock']),
      add('a2', 'A', ['Rock']),
      add('c1', 'C', ['Jazz']),
      add('o1', 'O', ['Rock'], true),
      add('used', 'D', ['Rock']),
    ])
    return createTestMedia({ id: 'anchor', artistId: 'A', artistName: 'A', genres: ['Rock'] })
  }

  it('leads with genre neighbours, then the same artist, then fills from the library', async () => {
    const anchor = await seeded()
    const ids = await localRadioCandidates(lib, anchor, new Set(['used']), 10, [])
    expect(ids[0]).toBe('b1')
    expect(new Set(ids)).toEqual(new Set(['b1', 'a2', 'c1']))
  })

  it('puts Last.fm similar artists first', async () => {
    const anchor = await seeded()
    const ids = await localRadioCandidates(lib, anchor, new Set(), 10, ['C'])
    expect(ids[0]).toBe('c1')
  })

  it('never suggests Outside tracks or the anchor', async () => {
    const anchor = await seeded()
    const ids = await localRadioCandidates(lib, anchor, new Set(), 10, [])
    expect(ids).not.toContain('o1')
    expect(ids).not.toContain('anchor')
  })
})

describe('commitRadioMedia', () => {
  it('stores radio tracks so the queue can hold them, without overwriting library rows', async () => {
    const lib = await makeTestLibrary()
    const home = song('Home', 'A')
    await commitRadioMedia(lib, [home])
    const away = song('Away', 'B', true)
    await commitRadioMedia(lib, [song('Home', 'A', true), away])
    expect(await lib.query('SELECT id, outside FROM media ORDER BY outside')).toEqual([
      { id: home.media.id, outside: 0 },
      { id: away.media.id, outside: 1 },
    ])
  })

  it('does not delete an Outside track that has a library copy in the same batch', async () => {
    const lib = await makeTestLibrary()
    const single = normalizeMedia({ title: 'Hit', artistName: 'A', albumName: 'Single', outside: true, stream: { subsonic: { service: 'subsonic', uris: [{ uri: 'https://o/rest/stream.view?id=1' }] } } })
    const album = normalizeMedia({ title: 'Hit', artistName: 'A', albumName: 'LP', stream: { subsonic: { service: 'subsonic', uris: [{ uri: 'https://o/rest/stream.view?id=2' }] } } })
    await commitRadioMedia(lib, [single, album])
    expect(await lib.query('SELECT id FROM media WHERE id = ?', [single.media.id])).toEqual([{ id: single.media.id }])
  })
})
