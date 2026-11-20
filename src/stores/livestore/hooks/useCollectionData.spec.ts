import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { makeTestStore, appStoreFor, storeMedia, type TestLiveStore } from '../../../test-utils/liveStore'

// Referentially stable: the snapshot effect keys on query identity only.
const storeHolder: { current: object | null } = { current: null }

vi.mock('../store', () => ({
  useAppStore: () => storeHolder.current,
}))
vi.mock('./useFavorites', () => {
  // Referentially stable: the real hook memoizes its LiveStore-derived Set.
  const favoriteIds = new Set<string>()
  return { useFavoriteIds: () => favoriteIds }
})

// Mutable so a test can change the search term and force a new snapshot.
const mockUiState: { activeFilters: Record<string, unknown>; searchTerm: string } = {
  activeFilters: { artists: [], types: [], genres: [], providers: [], favorites: false },
  searchTerm: '',
}

vi.mock('../../uiStore', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel(mockUiState),
}))

import { useCollectionData } from './useCollectionData'

const item = (id: string, title: string, outside = false) => ({
  id,
  title,
  artist: { id: 'a1', name: 'Artist' },
  album: { id: 'al1', name: 'Album', artistId: 'a1' },
  type: 'audio',
  stream: {},
  genres: [],
  outside,
})

let store: TestLiveStore

beforeEach(async () => {
  store = await makeTestStore()
  storeHolder.current = { ...appStoreFor(store), query: store.query.bind(store) }
  mockUiState.searchTerm = ''
})

afterEach(async () => {
  await store.shutdownPromise()
})

describe('useCollectionData', () => {
  it('returns every matching id ordered by title, with the count', async () => {
    storeMedia(store, [item('c', 'Charlie'), item('a', 'Alpha'), item('b', 'Bravo'), item('x', 'Away', true)])

    const { result } = renderHook(() => useCollectionData())

    await waitFor(() => expect(result.current.fetching).toBe(false))
    expect(result.current.ids).toEqual(['a', 'b', 'c'])
    expect(result.current.count).toBe(3)
  })

  it('reports an empty collection', async () => {
    const { result } = renderHook(() => useCollectionData())

    await waitFor(() => expect(result.current.fetching).toBe(false))
    expect(result.current.ids).toEqual([])
    expect(result.current.count).toBe(0)
  })

  it('keeps the id snapshot when media is added, until the filter changes', async () => {
    storeMedia(store, [item('a', 'Alpha love')])
    const { result, rerender } = renderHook(() => useCollectionData())
    await waitFor(() => expect(result.current.ids).toEqual(['a']))

    storeMedia(store, [item('b', 'Bravo love')])
    rerender()
    expect(result.current.ids).toEqual(['a'])

    mockUiState.searchTerm = 'love'
    rerender()
    await waitFor(() => expect(result.current.ids).toEqual(['a', 'b']))
  })

  it('resolveAllIds() reads the current matches at call time', async () => {
    storeMedia(store, [item('a', 'Alpha')])
    const { result } = renderHook(() => useCollectionData())
    await waitFor(() => expect(result.current.fetching).toBe(false))

    storeMedia(store, [item('b', 'Bravo')])
    let allIds: string[] = []
    await act(async () => {
      allIds = await result.current.resolveAllIds()
    })
    expect(allIds).toEqual(['a', 'b'])
  })
})
