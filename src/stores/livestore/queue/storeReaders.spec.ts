/**
 * Tests for the synchronous queue store readers: `readQueue` (canonical
 * normalized read, against a fake store routed by generated SQL) and
 * `resolveCurrentPlayingSongId` (against a real in-memory store).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import type { LiveStore } from '../accessor'
import { readQueue, resolveCurrentPlayingSongId, assembleQueueState } from './storeReaders'
import { encodePermutation, permutationOf, shuffledIndices } from './resolution'
import type { QueueHeadRow } from './types'
import { events } from '../schema'
import { makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'

interface FakeStore {
  query: Mock
  commit: Mock
}

interface QueueFixture {
  head?: Record<string, unknown>
  ordered?: string[]
  random?: string[]
}

const makeHead = (overrides: Record<string, unknown> = {}) => ({
  id: 'default',
  currentPlaying: 0,
  currentTrackId: null,
  shuffle: false,
  repeat: false,
  randomOrder: null,
  updatedAt: new Date(),
  ...overrides,
})

/**
 * The head row's `randomOrder` blob is derived from the fixture's ordered +
 * random lists, mirroring what the QueueUpdated materializer stores. `random`
 * is the shuffled *track id* list, as the event carries it.
 */
function withPermutation(fix: QueueFixture): QueueFixture {
  if (!fix.head) return fix
  // An explicit head.randomOrder wins (used to feed a malformed blob).
  if (fix.random === undefined) return fix
  const random = fix.random
  return {
    ...fix,
    head: {
      ...fix.head,
      randomOrder:
        random.length > 0
          ? encodePermutation(permutationOf(fix.ordered ?? [], random))
          : null,
    },
  }
}

/**
 * Route a queryDb def (label = generated SQL) against the fixture. Used by
 * `readQueue`, which issues a head query and an items query.
 */
function routeDefQuery(fix: QueueFixture, def: { label?: string; hash?: string }): unknown[] {
  const label = def.label ?? ''
  if (label.includes('FROM \'queue\' WHERE "id"')) {
    return fix.head ? [fix.head] : []
  }
  if (label.includes('json_group_array(trackId')) {
    // The ids query maps its single aggregated row to the ordered id list.
    return fix.ordered ?? []
  }
  throw new Error(`Unrouted query: ${label}`)
}

const makeStore = (fixture: QueueFixture = {}): FakeStore => {
  const fix = withPermutation(fixture)
  return {
    query: vi.fn((arg: unknown) => routeDefQuery(fix, arg as { label?: string; hash?: string })),
    commit: vi.fn(async () => undefined),
  }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('readQueue', () => {
  it('returns null when no head row exists', async () => {
    expect(await readQueue(makeStore() as unknown as LiveStore)).toBeNull()
  })

  it('normalizes head row plus item rows into QueueState', async () => {
    const store = makeStore({
      head: makeHead({ currentPlaying: 1, shuffle: true, repeat: false }),
      ordered: ['a', 'b'],
      random: ['b', 'a'],
    })
    expect(await readQueue(store as unknown as LiveStore)).toEqual({
      trackIds: ['a', 'b'],
      randomTrackIds: ['b', 'a'],
      currentPlaying: 1,
      currentTrackId: null,
      shuffle: true,
      repeat: false,
      radio: null,
    })
  })

  it('treats an empty-string currentTrackId as null and sorts item rows by position', async () => {
    const store = makeStore({
      head: makeHead({ currentTrackId: '', repeat: true }),
      // Deliberately out of order — readQueue must sort by position.
      ordered: ['b', 'x'],
    })
    expect(await readQueue(store as unknown as LiveStore)).toEqual({
      trackIds: ['b', 'x'],
      randomTrackIds: [],
      currentPlaying: 0,
      currentTrackId: null,
      shuffle: false,
      repeat: true,
      radio: null,
    })
  })

  it('falls back to the ordered list when shuffle is on with no stored permutation', async () => {
    // The append path omits randomTrackIds, so shuffle can be on with no
    // order stored. The active list must then BE the ordered list: the UI
    // renders it and the step actions walk it, matching deriveCurrentTrackId.
    const store = makeStore({
      head: makeHead({ shuffle: true }),
      ordered: ['a', 'b'],
    })
    expect(await readQueue(store as unknown as LiveStore)).toEqual({
      trackIds: ['a', 'b'],
      randomTrackIds: ['a', 'b'],
      currentPlaying: 0,
      currentTrackId: null,
      shuffle: true,
      repeat: false,
      radio: null,
    })
  })

  it('warns and falls back to the ordered list when the stored permutation blob is malformed', async () => {
    // randomOrder is present but undecodable (byte length not a multiple of
    // 4): the format changed under us, so the fallback must not be silent.
    const store = makeStore({
      head: makeHead({ shuffle: true, randomOrder: new Uint8Array([1, 0, 0]) }),
      ordered: ['a', 'b'],
    })
    expect(await readQueue(store as unknown as LiveStore)).toEqual({
      trackIds: ['a', 'b'],
      randomTrackIds: ['a', 'b'],
      currentPlaying: 0,
      currentTrackId: null,
      shuffle: true,
      repeat: false,
      radio: null,
    })
    expect(console.warn).toHaveBeenCalledWith(
      '[queue] randomOrder blob could not be decoded; using the ordered list',
    )
  })

  it('returns the persisted currentTrackId when present', async () => {
    const store = makeStore({
      head: makeHead({ currentTrackId: 'pinned' }),
      ordered: ['a', 'b'],
    })
    expect((await readQueue(store as unknown as LiveStore))?.currentTrackId).toBe('pinned')
  })

  it('returns null and logs when the query fails', async () => {
    const store = makeStore()
    store.query.mockRejectedValue(new Error('db closed'))
    expect(await readQueue(store as unknown as LiveStore)).toBeNull()
    expect(console.error).toHaveBeenCalled()
  })
})

describe('assembleQueueState memoization', () => {
  const head = makeHead() as unknown as QueueHeadRow
  const rows = ['a', 'b']

  it('returns the same object for the same input references', () => {
    // useQuery hands back stable references across re-renders that the query
    // did not cause, so a re-render must not rebuild the track list.
    const first = assembleQueueState(head, rows)
    expect(assembleQueueState(head, rows)).toBe(first)
  })

  it('recomputes when the head row or the item rows change', () => {
    const first = assembleQueueState(head, rows)
    expect(assembleQueueState({ ...head } as QueueHeadRow, rows)).not.toBe(first)
    const second = assembleQueueState(head, rows)
    expect(assembleQueueState(head, [...rows])).not.toBe(second)
  })
})

describe('resolveCurrentPlayingSongId', () => {
  let store: TestLiveStore
  beforeEach(async () => {
    store = await makeTestStore()
  })
  afterEach(async () => {
    await store.shutdownPromise()
  })

  const ordered = ['song-1', 'song-2', 'song-3']
  const resolve = () => resolveCurrentPlayingSongId(() => store)
  /** A queue whose head has a position but no persisted currentTrackId (pre-column rows, list edits). */
  const withoutCurrentTrackId = (currentPlaying: number) => {
    store.commit(events.queueUpdated({ id: 'default', trackIds: ordered, currentPlaying: 0, shuffle: false, repeat: false }))
    store.commit(events.queueTrackRemoved({ queueId: 'default', trackId: 'absent', currentPlaying, currentTrackId: null }))
  }

  it('returns null when liveStore getter returns null', () => {
    expect(resolveCurrentPlayingSongId(() => null)).toBeNull()
  })

  it('returns null when queue table is empty', () => {
    expect(resolve()).toBeNull()
  })

  it('resolves song ID using currentTrackId (authoritative)', () => {
    store.commit(events.queueUpdated({ id: 'default', trackIds: ordered, currentPlaying: 1, shuffle: false, repeat: false }))
    expect(resolve()).toBe('song-2')
  })

  it('falls back to the queue_items point read when currentTrackId is null', () => {
    withoutCurrentTrackId(2)
    expect(resolve()).toBe('song-3')
  })

  it('maps the shuffled position through the permutation when shuffle is on', () => {
    withoutCurrentTrackId(0)
    const seed = 7
    store.commit(events.queueShuffleSeeded({ queueId: 'default', seed, currentPlaying: 1 }))
    const orderedIndex = shuffledIndices(ordered.length, seed)[1]
    expect(orderedIndex).toBeDefined()
    expect(resolve()).toBe(ordered[orderedIndex ?? -1])
  })

  it('returns null when the point read finds no item row', () => {
    withoutCurrentTrackId(7)
    expect(resolve()).toBeNull()
  })
})
