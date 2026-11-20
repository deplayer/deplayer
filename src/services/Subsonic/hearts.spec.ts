import axios from 'axios'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const toastError = vi.fn()
vi.mock('react-toastify', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))

import { mirrorHeart } from './hearts'
import { makeTestLibrary, storeLibraryMedia } from '../../test-utils/library'
import type { LibraryClient } from '../../stores/library/client'

const addTrack = (lib: LibraryClient, id: string, outside: boolean) =>
  storeLibraryMedia(lib, [{
    id,
    title: id,
    outside,
    stream: { subsonic: { service: 'subsonic', uris: [{ uri: `https://octo.example/rest/stream.view?u=u&p=p&id=${id}` }] } },
  }])

describe('mirrorHeart', () => {
  let lib: LibraryClient
  beforeEach(async () => {
    vi.restoreAllMocks()
    toastError.mockReset()
    lib = await makeTestLibrary()
  })

  it('stars the track on its Subsonic server', async () => {
    await addTrack(lib, 'lib', false)
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ data: { 'subsonic-response': { status: 'ok' } } })
    await mirrorHeart('lib', true, lib)
    expect(new URL(get.mock.calls[0]?.[0] as string).pathname).toBe('/rest/star.view')
  })

  it('tells the user when an Outside track could not be requested', async () => {
    await addTrack(lib, 'away', true)
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'))
    await mirrorHeart('away', true, lib)
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when a library favorite fails to mirror', async () => {
    await addTrack(lib, 'lib', false)
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await mirrorHeart('lib', true, lib)
    expect(toastError).not.toHaveBeenCalled()
  })
})
