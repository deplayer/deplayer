import axios from 'axios'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import MockAdapter from 'axios-mock-adapter'

import exampleSongs from './mstreamExampleSongs.json'
import SubsonicApiProvider from './SubsonicApiProvider'

// Setting mock to default instance
const mock = new MockAdapter(axios)

// Mock any GET request to /db/album-songs
// arguments for reply are (status, data, headers)
mock.onGet(/rest\/search/).reply(200, {
  'subsonic-response': {
    searchResult3: {
      song: exampleSongs,
      album: []
    }
  }
}
)

describe('SubsonicApiProvider', () => {
  const mstreamRepo = new SubsonicApiProvider({ baseUrl: '', user: 'test', password: 'test' }, 'subsonic')

  it('should handle song search', async () => {
    expect.assertions(3)

    expect(mstreamRepo.search('Bad brains')).toBeInstanceOf(Promise)

    return mstreamRepo.search('Commando 9mm').then((results) => {
      expect(results).toBeInstanceOf(Array)
      expect(results.length).toBe(2)
    })
  })
})

describe('SubsonicApiProvider.mapSongs outside tracks', () => {
  const provider = new SubsonicApiProvider({ baseUrl: 'https://octo.example', user: 'u', password: 'p' }, 'subsonic')

  it('maps isExternal songs to outside media', () => {
    const [outside, library] = provider.mapSongs([
      { id: 'abc', title: 'Away', artist: 'A', album: 'B', isExternal: true },
      { id: 'lib', title: 'Home', artist: 'A', album: 'B', path: 'A/B/home.flac' },
    ])
    expect(outside?.media.outside).toBe(true)
    expect(library?.media.outside).toBe(false)
  })
})

describe('SubsonicApiProvider.healthcheck', () => {
  beforeEach(() => { vi.restoreAllMocks() })

  const make = () => new SubsonicApiProvider(
    { baseUrl: 'https://nav.example.com', user: 'u', password: 'p' },
    'subsonic',
  )

  it('returns connected when ping responds with status="ok"', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: { 'subsonic-response': { status: 'ok', version: '1.16.1' } },
    })
    const res = await make().healthcheck!()
    expect(res.status).toBe('connected')
    expect(typeof res.checkedAt).toBe('number')
  })

  it('returns authFailed on error code 40', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: { 'subsonic-response': { status: 'failed', error: { code: 40, message: 'wrong password' } } },
    })
    const res = await make().healthcheck!()
    expect(res.status).toBe('authFailed')
    expect(res.error).toBe('wrong password')
  })

  it('returns unreachable on network error', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('ECONNREFUSED'))
    const res = await make().healthcheck!()
    expect(res.status).toBe('unreachable')
    expect(res.error).toContain('ECONNREFUSED')
    expect(typeof res.latencyMs).toBe('number')
  })
})

describe('SubsonicApiProvider.getSimilarSongs2', () => {
  beforeEach(() => { vi.restoreAllMocks() })

  it('asks for similar songs to a track and maps them, outside ones flagged', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({
      data: { 'subsonic-response': { status: 'ok', similarSongs2: { song: [
        { id: 'o1', title: 'Away', artist: 'B', album: 'C', isExternal: true },
        { id: 'l1', title: 'Home', artist: 'D', album: 'E', path: 'D/E/home.flac' },
      ] } } },
    })
    const provider = new SubsonicApiProvider({ baseUrl: 'https://octo.example', user: 'u', password: 'p' }, 'subsonic')
    const songs = await provider.getSimilarSongs2('seed1', 25)
    const url = new URL(get.mock.calls[0]?.[0] as string)
    expect(url.pathname).toBe('/rest/getSimilarSongs2.view')
    expect(url.searchParams.get('id')).toBe('seed1')
    expect(url.searchParams.get('count')).toBe('25')
    expect(songs.map((s) => [s.media.title, s.media.outside])).toEqual([['Away', true], ['Home', false]])
  })

  it('returns an empty list when the server has no similar songs', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { 'subsonic-response': { status: 'ok', similarSongs2: {} } } })
    const provider = new SubsonicApiProvider({ baseUrl: 'https://octo.example', user: 'u', password: 'p' }, 'subsonic')
    expect(await provider.getSimilarSongs2('seed1', 25)).toEqual([])
  })
})

describe('SubsonicApiProvider.getSimilarSongs2 timeout', () => {
  it('bounds the radio request so the library fallback can take over', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ data: { 'subsonic-response': { status: 'ok', similarSongs2: {} } } })
    await new SubsonicApiProvider({ baseUrl: 'https://octo.example', user: 'u', password: 'p' }, 'subsonic').getSimilarSongs2('x', 5)
    expect(get.mock.calls[0]?.[1]).toMatchObject({ timeout: 10000 })
  })
})
