import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { appStoreFor, makeTestStore, type TestLiveStore } from '../../../test-utils/liveStore'
import { libraryWrapper, makeTestLibrary, storeLibraryMedia } from '../../../test-utils/library'
import type { LibraryClient } from '../../library/client'
import { useGenres, useMediaByGenre, useSongsByGenre } from './useGenres'

let store: TestLiveStore
let lib: LibraryClient

vi.mock('../store', () => ({ useAppStore: () => appStoreFor(store) }))

beforeEach(async () => {
  store = await makeTestStore()
  lib = await makeTestLibrary()
  await storeLibraryMedia(lib, [
    { id: 'r1', title: 'One', genres: ['Rock'] },
    { id: 'r2', title: 'Two', genres: ['Rock', ' Jazz '] },
    { id: 'p1', title: 'Three', genres: ['Punk Rock'] },
    { id: 'out', title: 'Away', genres: ['Rock'], outside: true },
  ])
})

afterEach(async () => {
  await store.shutdownPromise()
})

describe('genre hooks over the library cache', () => {
  it('useSongsByGenre maps each genre to its track ids', async () => {
    const { result } = renderHook(() => useSongsByGenre(), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current).toEqual({ Jazz: ['r2'], 'Punk Rock': ['p1'], Rock: ['r1', 'r2'] }))
  })

  it('useGenres counts songs per genre, most first', async () => {
    const { result } = renderHook(() => useGenres(), { wrapper: libraryWrapper(lib) })
    await waitFor(() =>
      expect(result.current).toEqual([
        { name: 'Rock', count: 2 },
        { name: 'Jazz', count: 1 },
        { name: 'Punk Rock', count: 1 },
      ]),
    )
  })

  it('useMediaByGenre matches the genre exactly and skips outside tracks', async () => {
    const { result } = renderHook(() => useMediaByGenre('Rock'), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current.map((m) => m.id)).toEqual(['r1', 'r2']))
    expect(result.current[0]?.genres).toEqual(['Rock'])
  })

  it('useMediaByGenre returns [] without a genre', async () => {
    const { result } = renderHook(() => useMediaByGenre(null), { wrapper: libraryWrapper(lib) })
    expect(result.current).toEqual([])
  })
})
