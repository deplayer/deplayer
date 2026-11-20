import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { appStoreFor, makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import { libraryWrapper, makeTestLibrary, storeLibraryMedia } from '../../../test-utils/library'
import type { LibraryClient } from '../../library/client'

let store: TestLiveStore
let lib: LibraryClient

vi.mock('../store', () => ({ useAppStore: () => appStoreFor(store) }))
// appStoreFor's useQuery is not memoized; a stable favorites Set keeps the
// clause memo (and the snapshot effect) from re-running every render.
vi.mock('./useFavorites', () => {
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

beforeEach(async () => {
  store = await makeTestStore()
  lib = await makeTestLibrary()
  mockUiState.searchTerm = ''
})

afterEach(async () => {
  await store.shutdownPromise()
})

const render = () => renderHook(() => useCollectionData(), { wrapper: libraryWrapper(lib) })

describe('useCollectionData', () => {
  it('returns every matching id ordered by title, with the count', async () => {
    await storeLibraryMedia(lib, [
      { id: 'c', title: 'Charlie' },
      { id: 'a', title: 'Alpha' },
      { id: 'b', title: 'Bravo' },
      { id: 'x', title: 'Away', outside: true },
    ])
    const { result } = render()
    await waitFor(() => expect(result.current.fetching).toBe(false))
    expect(result.current.ids).toEqual(['a', 'b', 'c'])
    await waitFor(() => expect(result.current.count).toBe(3))
  })

  it('reports an empty collection', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.fetching).toBe(false))
    expect(result.current.ids).toEqual([])
    await waitFor(() => expect(result.current.count).toBe(0))
  })

  it('collection count updates after applySyncPage and the snapshot follows it', async () => {
    await storeLibraryMedia(lib, [{ id: 'a', title: 'Alpha' }])
    const { result } = render()
    await waitFor(() => expect(result.current.ids).toEqual(['a']))
    await act(() => storeLibraryMedia(lib, [{ id: 'b', title: 'Bravo' }]))
    await waitFor(() => expect(result.current.count).toBe(2))
    await waitFor(() => expect(result.current.ids).toEqual(['a', 'b']))
  })

  it('refetches the snapshot when the search changes', async () => {
    await storeLibraryMedia(lib, [{ id: 'a', title: 'Alpha love' }, { id: 'b', title: 'Bravo' }])
    const { result, rerender } = render()
    await waitFor(() => expect(result.current.ids).toEqual(['a', 'b']))
    mockUiState.searchTerm = 'love'
    rerender()
    await waitFor(() => expect(result.current.ids).toEqual(['a']))
  })

  it('resolveAllIds() reads the current matches at call time', async () => {
    await storeLibraryMedia(lib, [{ id: 'a', title: 'Alpha' }])
    const { result } = render()
    await waitFor(() => expect(result.current.fetching).toBe(false))
    await storeLibraryMedia(lib, [{ id: 'b', title: 'Bravo' }])
    let allIds: string[] = []
    await act(async () => {
      allIds = await result.current.resolveAllIds()
    })
    expect(allIds).toEqual(['a', 'b'])
  })
})
