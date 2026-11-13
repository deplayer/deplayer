import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import { addNextAction, addToQueueAction, playAllAction, playNextAction } from './actions'
import { extendRadioAction, startRadioAction, endRadioAction, upcomingRadioCount } from './radio'
import { readQueue } from './storeReaders'
import type { RadioSeed } from './types'

const seed: RadioSeed = { kind: 'track', id: 'seed', label: 'Seed song' }

describe('Radio on the Playback queue', () => {
  let store: TestLiveStore
  beforeEach(async () => { store = await makeTestStore() })
  afterEach(() => store.shutdownPromise())

  it('start radio replaces the queue and marks its tracks', async () => {
    await playAllAction(store, ['old1', 'old2'])
    await startRadioAction(store, seed, ['seed', 'r1', 'r2'])
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['seed', 'r1', 'r2'])
    expect(q?.currentPlaying).toBe(0)
    expect(q?.radio).toEqual({ seed, trackIds: ['seed', 'r1', 'r2'] })
  })

  it('replacing the queue ends the radio', async () => {
    await startRadioAction(store, seed, ['seed', 'r1'])
    await playAllAction(store, ['album1'])
    expect((await readQueue(store))?.radio).toBeNull()
  })

  it('extending appends after the queue and adds to the radio tracks', async () => {
    await playAllAction(store, ['a1', 'a2'])
    await extendRadioAction(store, seed, ['r1', 'r2'])
    await extendRadioAction(store, seed, ['r3'])
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['a1', 'a2', 'r1', 'r2', 'r3'])
    expect(q?.radio).toEqual({ seed, trackIds: ['r1', 'r2', 'r3'] })
  })

  it('a track added to the queue during radio plays before the upcoming radio tracks', async () => {
    await startRadioAction(store, seed, ['seed', 'r1', 'r2'])
    await addToQueueAction(store, ['mine'])
    expect((await readQueue(store))?.trackIds).toEqual(['seed', 'mine', 'r1', 'r2'])
  })

  it('tracks added after a played radio track still go before the upcoming ones', async () => {
    await startRadioAction(store, seed, ['seed', 'r1', 'r2'])
    await playNextAction(store)
    await addToQueueAction(store, ['mine'])
    await addNextAction(store, ['next'])
    expect((await readQueue(store))?.trackIds).toEqual(['seed', 'r1', 'next', 'mine', 'r2'])
  })

  it('counts upcoming radio tracks after the playing one', async () => {
    await startRadioAction(store, seed, ['seed', 'r1', 'r2', 'r3'])
    await playNextAction(store)
    expect(upcomingRadioCount((await readQueue(store))!)).toBe(2)
  })

  it('ending the radio keeps the queue and drops the marks', async () => {
    await startRadioAction(store, seed, ['seed', 'r1'])
    await endRadioAction(store)
    const q = await readQueue(store)
    expect(q?.trackIds).toEqual(['seed', 'r1'])
    expect(q?.radio).toBeNull()
  })
})
