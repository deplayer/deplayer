import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import {
  addNextAction,
  addToQueueAction,
  playAllAction,
  playNextAction,
  removeFromQueueAction,
  setCurrentPlayingAction,
  toggleShuffleAction,
} from './actions'
import { readQueue } from './storeReaders'
import { resolveCurrentSongId } from './resolution'

/**
 * Incremental queue edits (QueueTracksInserted / QueueTrackRemoved /
 * QueueShuffleSeeded) run SQL row moves inside the materializers, so they are
 * checked against a real store: the resulting rows must be exactly what a full
 * rewrite of the list would have produced.
 */
let store: TestLiveStore

const rows = () =>
  store.query({
    query: "SELECT id, position, trackId FROM queue_items WHERE queueId = 'default' ORDER BY position",
    bindValues: [],
  }) as Array<{ id: string; position: number; trackId: string }>

/** Rows are contiguous from 0 and ids are unique. */
const expectWellFormedRows = () => {
  const all = rows()
  all.forEach((row, i) => expect(row.position).toBe(i))
  expect(new Set(all.map((row) => row.id)).size).toBe(all.length)
}

const head = () =>
  (store.query({
    query: "SELECT currentPlaying, currentTrackId FROM queue WHERE id = 'default'",
    bindValues: [],
  }) as Array<{ currentPlaying: number | null; currentTrackId: string | null }>)[0]

describe('incremental queue edits on a real store', () => {
  beforeEach(async () => {
    store = await makeTestStore()
  })

  afterEach(async () => {
    await store.shutdownPromise()
  })

  it('appends tracks after the existing ones', async () => {
    await playAllAction(store, ['a', 'b', 'c'])
    await addToQueueAction(store, ['d', 'e'])

    expect((await readQueue(store))?.trackIds).toEqual(['a', 'b', 'c', 'd', 'e'])
    expectWellFormedRows()
  })

  it('inserts Play Next tracks after the current one and keeps the current song', async () => {
    await playAllAction(store, ['a', 'b', 'c', 'd'])
    await setCurrentPlayingAction(store, 1)
    await addNextAction(store, ['x', 'y'])
    await addNextAction(store, ['z'])

    const queue = await readQueue(store)
    expect(queue?.trackIds).toEqual(['a', 'b', 'z', 'x', 'y', 'c', 'd'])
    expect(head()).toEqual({ currentPlaying: 1, currentTrackId: 'b' })
    expectWellFormedRows()

    await playNextAction(store)
    expect(resolveCurrentSongId(await readQueue(store))).toBe('z')
  })

  it('removes every occurrence of a track and closes the gaps', async () => {
    await playAllAction(store, ['a', 'b', 'a', 'c', 'a', 'd'])
    await setCurrentPlayingAction(store, 3)
    await removeFromQueueAction(store, 'a')

    expect((await readQueue(store))?.trackIds).toEqual(['b', 'c', 'd'])
    expectWellFormedRows()
  })

  it('clamps the current position when the tail is removed', async () => {
    await playAllAction(store, ['a', 'b', 'c'])
    await setCurrentPlayingAction(store, 2)
    await removeFromQueueAction(store, 'c')

    expect(head()).toEqual({ currentPlaying: 1, currentTrackId: 'b' })
    expectWellFormedRows()
  })

  it('removing an absent track leaves the list intact', async () => {
    await playAllAction(store, ['a', 'b'])
    await removeFromQueueAction(store, 'zz')

    expect((await readQueue(store))?.trackIds).toEqual(['a', 'b'])
    expectWellFormedRows()
  })

  it('enables shuffle from a seed: a full permutation that keeps the current song playing', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `t${i}`)
    await playAllAction(store, ids)
    await setCurrentPlayingAction(store, 7)
    await toggleShuffleAction(store, true)

    const queue = await readQueue(store)
    expect(queue?.shuffle).toBe(true)
    expect([...(queue?.randomTrackIds ?? [])].sort()).toEqual([...ids].sort())
    // The position is re-indexed into the shuffled order, onto the same song.
    expect(queue?.randomTrackIds?.[queue.currentPlaying ?? -1]).toBe('t7')
  })
})
