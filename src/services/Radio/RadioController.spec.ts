import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import { RadioController, type RadioControllerOptions } from './RadioController'
import type { RadioDeps } from './RadioService'
import { makeTestStore, type TestLiveStore } from '../../test-utils/liveStore'
import { makeTestLibrary, storeLibraryMedia } from '../../test-utils/library'
import type { LibraryClient } from '../../stores/library/client'
import { playAllAction, playNextAction, readQueue, startRadioAction, toggleRepeatAction } from '../../stores/livestore/queue'
import type { SettingsShape } from '../settings/shape'
import { events } from '../../stores/livestore/schema'
import * as types from '../../constants/ActionTypes'

const track = (id: string, artist = 'A') => ({
  id, title: id, artist: { id: artist, name: artist }, album: { id: `${artist}-lp`, name: 'LP' }, genres: ['Rock'],
})

describe('RadioController', () => {
  let store: TestLiveStore
  let lib: LibraryClient
  let dispatch: Mock<RadioControllerOptions['dispatch']>
  let notify: Mock<RadioControllerOptions['notify']>
  let settings: SettingsShape
  let suggestions: string[][]
  let localCandidates: Mock<RadioDeps['localCandidates']>

  const deps = (): RadioDeps => ({
    similarFromServer: vi.fn().mockResolvedValue(null),
    commitMedia: vi.fn(),
    localCandidates,
  })
  const controller = () => new RadioController({ getStore: () => store, getLibrary: () => lib, getSettings: async () => settings, makeDeps: deps, dispatch, notify, isPlaying: () => true })

  beforeEach(async () => {
    store = await makeTestStore()
    lib = await makeTestLibrary()
    await storeLibraryMedia(lib, ['a1', 'a2', 'a3', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((id) => track(id)))
    dispatch = vi.fn<RadioControllerOptions['dispatch']>()
    notify = vi.fn<RadioControllerOptions['notify']>()
    settings = { providers: {}, app: {} }
    suggestions = [['r1', 'r2'], ['r3', 'r4'], ['r5', 'r6']]
    localCandidates = vi.fn<RadioDeps['localCandidates']>(async () => suggestions.shift() ?? [])
  })
  afterEach(() => store.shutdownPromise())

  it('start radio from a track replaces the queue and plays the track', async () => {
    await playAllAction(store, ['a1', 'a2'])
    await controller().start({ kind: 'track', id: 'a3', label: 'a3' })
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['a3', 'r1', 'r2'])
    expect(q?.radio?.seed.id).toBe('a3')
    expect(dispatch).toHaveBeenCalledWith({ type: types.PLAY_SONG, songId: 'a3' })
  })

  it('RadioController artist seed orders by readPlayCounts', async () => {
    store.commit(events.mediaPlayed({ id: 'a2' }))
    store.commit(events.mediaPlayed({ id: 'a2' }))
    store.commit(events.mediaPlayed({ id: 'a3' }))
    await controller().start({ kind: 'artist', id: 'A', label: 'A' })
    expect((await readQueue(store))?.trackIds[0]).toBe('a2')
  })

  it('start radio from the playing track keeps it playing', async () => {
    await playAllAction(store, ['a1', 'a2'])
    await controller().start({ kind: 'track', id: 'a1', label: 'a1' })
    expect(dispatch).not.toHaveBeenCalled()
    expect((await readQueue(store))?.trackIds).toEqual(['a1', 'r1', 'r2'])
  })

  it('tops up the radio when few radio tracks remain', async () => {
    await startRadioAction(store, { kind: 'track', id: 'a1', label: 'a1' }, ['a1', 'r1', 'r2'])
    suggestions = [['r3', 'r4']]
    await controller().onTrackStarted()
    expect((await readQueue(store))?.trackIds).toEqual(['a1', 'r1', 'r2', 'r3', 'r4'])
  })

  it('does not top up while enough radio tracks remain', async () => {
    await startRadioAction(store, { kind: 'track', id: 'a1', label: 'a1' }, ['a1', 'r1', 'r2', 'r3', 'r4'])
    await controller().onTrackStarted()
    expect(localCandidates).not.toHaveBeenCalled()
  })

  it('Autoplay continues the queue with a radio from its last track', async () => {
    await playAllAction(store, ['a1', 'a2'])
    await playNextAction(store)
    await controller().onTrackStarted()
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['a1', 'a2', 'r1', 'r2'])
    expect(q?.radio?.seed).toEqual({ kind: 'track', id: 'a2', label: 'a2' })
  })

  it('Autoplay waits until the last track is playing', async () => {
    await playAllAction(store, ['a1', 'a2'])
    await controller().onTrackStarted()
    expect(localCandidates).not.toHaveBeenCalled()
  })

  it('Autoplay stays off when switched off', async () => {
    settings = { providers: {}, app: { autoplay: { enabled: false } } }
    await playAllAction(store, ['a1'])
    await controller().onTrackStarted()
    expect(localCandidates).not.toHaveBeenCalled()
  })

  it('neither Autoplay nor top-ups run while repeat is on', async () => {
    await startRadioAction(store, { kind: 'track', id: 'a1', label: 'a1' }, ['a1', 'r1'])
    await toggleRepeatAction(store, true)
    await controller().onTrackStarted()
    expect(localCandidates).not.toHaveBeenCalled()
  })

  it('drops a batch that arrives after the user replaced the queue', async () => {
    await playAllAction(store, ['a1'])
    localCandidates.mockImplementationOnce(async () => {
      await playAllAction(store, ['a2', 'a3'])
      return ['r1']
    })
    await controller().onTrackStarted()
    expect((await readQueue(store))?.trackIds).toEqual(['a2', 'a3'])
  })

  it('resumes playback when the queue ran out while the batch was loading', async () => {
    await playAllAction(store, ['a1'])
    const c = controller()
    let release!: () => void
    localCandidates.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(['r1']) }))
    const pending = c.onTrackStarted()
    await vi.waitFor(() => expect(localCandidates).toHaveBeenCalled())
    await c.onIdle('end-of-queue')
    release()
    await pending
    expect(dispatch).toHaveBeenCalledWith({ type: types.PLAY_NEXT })
  })

  it('tells the user when the radio finds nothing at the end of the queue', async () => {
    suggestions = []
    await playAllAction(store, ['a1'])
    await controller().onIdle('end-of-queue')
    expect(notify).toHaveBeenCalledWith('notifications.radio.empty')
  })

  it('a failing start tells the user instead of throwing', async () => {
    localCandidates.mockRejectedValueOnce(new Error('sql'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(controller().start({ kind: 'track', id: 'a1', label: 'a1' })).resolves.toBeUndefined()
    expect(notify).toHaveBeenCalledWith('notifications.radio.empty')
  })

  it('a stop that is not the end of the queue does not resume playback', async () => {
    await playAllAction(store, ['a1'])
    await controller().onIdle('stopped')
    expect(localCandidates).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })
})
