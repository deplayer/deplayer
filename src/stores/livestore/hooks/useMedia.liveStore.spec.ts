import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { appStoreFor, makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import { events } from '../schema'
import { useMediaMapForIds, useRecentlyPlayed, useSearchMediaIds } from './useMedia'

let store: TestLiveStore

vi.mock('../store', () => ({ useAppStore: () => appStoreFor(store) }))

const addMedia = (id: string, title: string, artistName: string) =>
  store.commit(
    events.mediaAdded({
      id,
      title,
      artist: { id: `artist-${artistName}`, name: artistName },
      album: { id: 'album-1', name: 'Album', artistId: `artist-${artistName}` },
      type: 'audio',
      stream: {},
      genres: [],
    }),
  )

describe('LiveStore media hooks against real query shapes', () => {
  beforeEach(async () => {
    store = await makeTestStore()
    addMedia('m1', 'Blue Song', 'Red Band')
    addMedia('m2', 'Green Song', 'Blue Band')
    addMedia('m3', 'Yellow', 'Other')
  })

  afterEach(async () => {
    await store.shutdownPromise()
  })

  it('useSearchMediaIds merges title and artist matches without duplicates', () => {
    const { result } = renderHook(() => useSearchMediaIds('blue'))
    expect([...result.current].sort()).toEqual(['m1', 'm2'])
  })

  it('useRecentlyPlayed returns played tracks newest first, once each', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      for (const [id, at] of [['m1', 1000], ['m2', 2000], ['m1', 3000]] as const) {
        vi.setSystemTime(at)
        store.commit(events.mediaPlayed({ id }))
      }
    } finally {
      vi.useRealTimers()
    }

    const { result } = renderHook(() => useRecentlyPlayed())
    expect(result.current.map((m) => m.id)).toEqual(['m1', 'm2'])
  })

  it('useMediaMapForIds returns the requested rows with JSON columns parsed', () => {
    store.commit(events.mediaUpdated({ id: 'm1', stream: { local: { service: 'local', uris: [] } }, cover: { thumbnailUrl: 't.jpg' } }))
    const { result } = renderHook(() => useMediaMapForIds(['m1', 'm3', 'missing']))
    expect(Object.keys(result.current).sort()).toEqual(['m1', 'm3'])
    expect(result.current.m1.title).toBe('Blue Song')
    expect(result.current.m1.stream).toEqual({ local: { service: 'local', uris: [] } })
    expect(result.current.m1.cover).toEqual({ thumbnailUrl: 't.jpg' })
  })

  it('useMediaMapForIds keeps unchanged rows identical and replaces changed ones', () => {
    const { result, rerender } = renderHook(({ ids }) => useMediaMapForIds(ids), { initialProps: { ids: ['m1', 'm2'] } })
    const first = result.current

    // Window moves: m2 stays in it and keeps its object.
    rerender({ ids: ['m2', 'm3'] })
    expect(result.current.m2).toBe(first.m2)

    store.commit(events.mediaUpdated({ id: 'm2', title: 'Renamed' }))
    rerender({ ids: ['m2', 'm3'] })
    expect(result.current.m2).not.toBe(first.m2)
    expect(result.current.m2.title).toBe('Renamed')
  })
})
