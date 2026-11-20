import { describe, it, expect, vi, beforeEach } from 'vitest'
import SubsonicApiProvider from './SubsonicApiProvider'
import axios from 'axios'

vi.mock('axios')
const mockedAxios = vi.mocked(axios, true)

const albumList = (albums: unknown[]) => ({
  data: { 'subsonic-response': { albumList2: { album: albums } } },
})
const albumDetail = (album: { id: string; year?: number }, songs: unknown[]) => ({
  data: { 'subsonic-response': { album: { ...album, song: songs } } },
})

describe('SubsonicApiProvider.streamAlbumsSince', () => {
  let provider: SubsonicApiProvider
  beforeEach(() => {
    vi.resetAllMocks()
    provider = new SubsonicApiProvider(
      { baseUrl: 'http://localhost', user: 'u', password: 'p' },
      'subsonic-1',
    )
  })

  it('yields page-sized chunks and stops at the `since` boundary', async () => {
    mockedAxios.get
      .mockResolvedValueOnce(albumList([
        { id: 'a1', created: '2026-03-18T00:00:00Z' },
        { id: 'a2', created: '2026-03-17T00:00:00Z' },
        { id: 'a3', created: '2026-03-10T00:00:00Z' },
      ]))
      .mockResolvedValueOnce(albumDetail({ id: 'a1', year: 2026 }, [
        { id: 's1', title: 'S1', artist: 'A', album: 'Al1', duration: 1, track: 1 },
      ]))
      .mockResolvedValueOnce(albumDetail({ id: 'a2', year: 2026 }, [
        { id: 's2', title: 'S2', artist: 'A', album: 'Al2', duration: 1, track: 1 },
      ]))

    const collected: string[] = []
    for await (const page of provider.streamAlbumsSince!('2026-03-15T00:00:00Z')) {
      for (const m of page.media) collected.push(m.media.title!)
    }
    expect(collected.sort()).toEqual(['S1', 'S2'])
  })

  it('first sync (since=null) pages the whole library with search3, one request per page', async () => {
    const songs = (from: number, n: number) => Array.from({ length: n }, (_, i) => (
      { id: `s${from + i}`, title: `S${from + i}`, artist: 'A', album: 'Al', duration: 1, track: 1 }
    ))
    mockedAxios.get.mockImplementation(async (url: string) => {
      const offset = Number(new URL(url).searchParams.get('songOffset'))
      return { data: { 'subsonic-response': { searchResult3: { song: offset === 0 ? songs(0, 2) : songs(2, 1) } } } }
    })

    const pages: { titles: string[]; nextCursor: number | null; hasMore: boolean }[] = []
    for await (const page of provider.streamAlbumsSince!(null, { pageSize: 2 })) {
      pages.push({ titles: page.media.map((m) => m.media.title!), nextCursor: page.nextCursor, hasMore: page.hasMore })
    }
    expect(pages).toEqual([
      { titles: ['S0', 'S1'], nextCursor: 2, hasMore: true },
      { titles: ['S2'], nextCursor: null, hasMore: false },
    ])
    const urls = mockedAxios.get.mock.calls.map((c) => new URL(c[0] as string))
    expect(urls.every((u) => u.pathname === '/rest/search3.view' && u.searchParams.get('query') === '')).toBe(true)
    expect(urls.map((u) => u.searchParams.get('songCount'))).toEqual(['2', '2'])
  })

  it('first sync resumes from the saved song offset', async () => {
    mockedAxios.get.mockResolvedValue({ data: { 'subsonic-response': { searchResult3: {} } } })
    const gen = provider.streamAlbumsSince!(null, { pageSize: 500, cursor: 1500 })
    while (!(await gen.next()).done) { /* drain */ }
    expect(new URL(mockedAxios.get.mock.calls[0]?.[0] as string).searchParams.get('songOffset')).toBe('1500')
  })

  it('delta sync fetches album details at most 3 at a time', async () => {
    let inFlight = 0
    let peak = 0
    mockedAxios.get.mockImplementation(async (url: string) => {
      if (url.includes('getAlbumList2')) {
        return albumList(Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, created: '2026-03-18T00:00:00Z' })))
      }
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return albumDetail({ id: 'x' }, [])
    })
    const gen = provider.streamAlbumsSince!('2026-03-15T00:00:00Z', { pageSize: 50 })
    while (!(await gen.next()).done) { /* drain */ }
    expect(peak).toBe(3)
  })

  it('prefetches the next page before yielding the current one', async () => {
    const calls: string[] = []
    let listCalls = 0
    mockedAxios.get.mockImplementation(async (url: string) => {
      calls.push(url)
      if (url.includes('getAlbumList2')) {
        listCalls++
        return listCalls === 1
          ? albumList([{ id: 'a1', created: '2026-03-18T00:00:00Z' }])
          : albumList([{ id: 'a2', created: '2026-03-10T00:00:00Z' }])
      }
      return albumDetail({ id: 'a1' }, [
        { id: 's1', title: 'S1', artist: 'A', album: 'Al1', duration: 1, track: 1 },
      ])
    })

    const gen = provider.streamAlbumsSince!('2026-03-15T00:00:00Z', { pageSize: 1 })

    const first = await gen.next()
    if (first.done) throw new Error('expected a first page')
    expect(first.value.media.map((m) => m.media.title)).toEqual(['S1'])
    expect(first.value.hasMore).toBe(true)
    expect(first.value.nextCursor).toBe(1)
    // (narrowed by the done-guard above)
    // The page-2 album list was already requested before page 1 was
    // yielded: its download overlaps whatever the consumer does with page 1.
    expect(calls.filter((u) => u.includes('getAlbumList2'))).toHaveLength(2)

    const second = await gen.next()
    // a2 predates `since`: boundary crossed, empty page, stream ends.
    if (second.done) throw new Error('expected a second page')
    expect(second.value.hasMore).toBe(false)
    expect(second.value.media).toEqual([])

    expect((await gen.next()).done).toBe(true)
  })
})
