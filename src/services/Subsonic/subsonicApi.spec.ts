import axios from 'axios'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { hasOctoRadio, starTrack, subsonicGet, clearOctoRadioCache } from './subsonicApi'
import { createTestMedia } from '../../test-utils/factories'

const endpoint = { baseUrl: 'https://octo.example', auth: { u: 'ana', p: 'pw', c: 'deplayer', v: '1.16.1' } }
const ok = (body: Record<string, unknown> = {}) => ({ data: { 'subsonic-response': { status: 'ok', ...body } } })
const subsonicMedia = (id: string) =>
  createTestMedia({ stream: { subsonic: { service: 'subsonic', uris: [{ uri: `https://octo.example/rest/stream.view?u=ana&p=pw&c=deplayer&v=1.11.0&id=${id}` }] } } })

describe('subsonicApi', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    clearOctoRadioCache()
  })

  it('subsonicGet sends credentials as JSON-format query params', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue(ok())
    await subsonicGet(endpoint, 'ping')
    const url = new URL(get.mock.calls[0]?.[0] as string)
    expect(url.pathname).toBe('/rest/ping.view')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ u: 'ana', p: 'pw', f: 'json' })
  })

  it('subsonicGet throws the server error on status failed', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: { 'subsonic-response': { status: 'failed', error: { code: 70, message: 'not found' } } },
    })
    await expect(subsonicGet(endpoint, 'star', { id: 'x' })).rejects.toThrow('not found')
  })

  it('starTrack stars and unstars the track id on its own server', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue(ok())
    await starTrack(subsonicMedia('S1'), true)
    await starTrack(subsonicMedia('S1'), false)
    const calls = get.mock.calls.map((c) => new URL(c[0] as string))
    expect(calls.map((u) => [u.pathname, u.searchParams.get('id')])).toEqual([
      ['/rest/star.view', 'S1'],
      ['/rest/unstar.view', 'S1'],
    ])
  })

  it('starTrack does nothing for media no Subsonic server streams', async () => {
    const get = vi.spyOn(axios, 'get')
    await starTrack(createTestMedia(), true)
    expect(get).not.toHaveBeenCalled()
  })

  it('hasOctoRadio detects the octoRadioSources extension', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue(ok({ openSubsonicExtensions: [{ name: 'octoRadioSources', versions: [1] }] }))
    expect(await hasOctoRadio(endpoint)).toBe(true)
  })

  it('hasOctoRadio is false for a plain server or an unreachable one', async () => {
    vi.spyOn(axios, 'get').mockResolvedValueOnce(ok({ openSubsonicExtensions: [{ name: 'songLyrics', versions: [1] }] }))
    expect(await hasOctoRadio(endpoint)).toBe(false)
    clearOctoRadioCache()
    vi.spyOn(axios, 'get').mockRejectedValueOnce(new Error('down'))
    expect(await hasOctoRadio(endpoint)).toBe(false)
  })
})

describe('subsonicApi timeouts', () => {
  it('bounds every Subsonic request so a hung server falls back instead of stalling', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue(ok())
    await subsonicGet(endpoint, 'ping')
    expect(get.mock.calls[0]?.[1]).toMatchObject({ timeout: 5000 })
  })
})
