import axios from 'axios'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const toastError = vi.fn()
vi.mock('react-toastify', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))

import { mirrorHeart } from './hearts'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { mediaEvents } from '../../stores/livestore/events/media'

const addTrack = (store: TestLiveStore, id: string, outside: boolean) =>
  store.commit(mediaEvents.mediaBulkAdded({
    media: [{
      id,
      title: id,
      artist: { id: 'a', name: 'A' },
      album: { id: 'al', name: 'Al', artistId: 'a' },
      type: 'audio',
      genres: [],
      outside,
      stream: { subsonic: { service: 'subsonic', uris: [{ uri: `https://octo.example/rest/stream.view?u=u&p=p&id=${id}` }] } },
    }],
  }))

describe('mirrorHeart', () => {
  let store: TestLiveStore
  beforeEach(async () => {
    vi.restoreAllMocks()
    toastError.mockReset()
    store = await makeTestStore()
  })
  afterEach(() => store.shutdownPromise())

  it('stars the track on its Subsonic server', async () => {
    addTrack(store, 'lib', false)
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ data: { 'subsonic-response': { status: 'ok' } } })
    await mirrorHeart(store, 'lib', true)
    expect(new URL(get.mock.calls[0][0] as string).pathname).toBe('/rest/star.view')
  })

  it('tells the user when an Outside track could not be requested', async () => {
    addTrack(store, 'away', true)
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'))
    await mirrorHeart(store, 'away', true)
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when a library favorite fails to mirror', async () => {
    addTrack(store, 'lib', false)
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await mirrorHeart(store, 'lib', true)
    expect(toastError).not.toHaveBeenCalled()
  })
})
