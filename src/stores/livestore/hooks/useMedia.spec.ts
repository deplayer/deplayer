import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { appStoreFor, makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import { libraryWrapper, makeTestLibrary, storeLibraryMedia } from '../../../test-utils/library'
import type { LibraryClient } from '../../library/client'
import { events } from '../schema'
import { useMediaById, useMediaMapForIds, useMostPlayed, useRecentlyPlayed, useSearchMediaIds } from './useMedia'
import { usePlayCounts } from './usePlayCounts'

let store: TestLiveStore
let lib: LibraryClient

vi.mock('../store', () => ({ useAppStore: () => appStoreFor(store) }))

const play = (id: string, at: number) => {
  vi.setSystemTime(at)
  store.commit(events.mediaPlayed({ id }))
}

describe('media hooks over the library cache', () => {
  beforeEach(async () => {
    store = await makeTestStore()
    lib = await makeTestLibrary()
    await storeLibraryMedia(lib, [
      { id: 'm1', title: 'Blue Song', artist: { id: 'red', name: 'Red Band' } },
      { id: 'm2', title: 'Green Song', artist: { id: 'blue', name: 'Blue Band' } },
      { id: 'm3', title: 'Yellow', artist: { id: 'other', name: 'Other' } },
      { id: 'out', title: 'Blue Outside', outside: true },
    ])
  })

  afterEach(async () => {
    vi.useRealTimers()
    await store.shutdownPromise()
  })

  it('useSearchMediaIds matches title or artist, excluding outside tracks', async () => {
    const { result } = renderHook(() => useSearchMediaIds('blue'), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect([...result.current].sort()).toEqual(['m1', 'm2']))
  })

  it('useRecentlyPlayed returns played tracks newest first, once each', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    play('m1', 1000)
    play('m2', 2000)
    play('m1', 3000)
    const { result } = renderHook(() => useRecentlyPlayed(), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current.map((m) => m.id)).toEqual(['m1', 'm2']))
  })

  it('useMostPlayed orders by playback_history counts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    play('m3', 1)
    play('m2', 2)
    play('m3', 3)
    play('out', 4)
    play('out', 5)
    play('out', 6)
    const { result } = renderHook(() => useMostPlayed(), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current.map((m) => [m.id, m.playCount])).toEqual([['m3', 2], ['m2', 1]]))
  })

  it('useMediaById carries the play count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    play('m1', 1)
    const { result } = renderHook(() => ({ media: useMediaById('m1'), counts: usePlayCounts() }), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current.media?.playCount).toBe(1))
  })

  it('useMediaMapForIds returns the requested rows with JSON columns parsed', async () => {
    await storeLibraryMedia(lib, [{ id: 'm4', title: 'Four', stream: { local: { service: 'local', uris: [] } } }])
    const { result } = renderHook(() => useMediaMapForIds(['m1', 'm4', 'missing']), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(Object.keys(result.current).sort()).toEqual(['m1', 'm4']))
    expect(result.current.m4?.stream).toEqual({ local: { service: 'local', uris: [] } })
  })

  it('useMediaMapForIds fills in after a later write', async () => {
    const { result } = renderHook(() => useMediaMapForIds(['late']), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current).toEqual({}))
    await act(() => storeLibraryMedia(lib, [{ id: 'late', title: 'Late' }]))
    await waitFor(() => expect(result.current.late?.title).toBe('Late'))
  })

  it('useMediaMapForIds keeps unchanged rows identical across a moving window', async () => {
    const { result, rerender } = renderHook(({ ids }) => useMediaMapForIds(ids), {
      wrapper: libraryWrapper(lib),
      initialProps: { ids: ['m1', 'm2'] },
    })
    await waitFor(() => expect(result.current.m2).toBeDefined())
    const first = result.current
    rerender({ ids: ['m2', 'm3'] })
    await waitFor(() => expect(result.current.m3).toBeDefined())
    expect(result.current.m2).toBe(first.m2)
  })
})
