import { describe, it, expect } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { libraryWrapper, makeTestLibrary, storeLibraryMedia } from '../../../test-utils/library'
import { useAlbumById, useRecentAlbums } from './useAlbums'

describe('album hooks', () => {
  it("carry the album artist's name from the artists table", async () => {
    const lib = await makeTestLibrary()
    await storeLibraryMedia(lib, [
      { id: 's1', title: 'One', artist: { id: 'ar1', name: 'The Band' }, album: { id: 'al1', name: 'First' } },
    ])
    const { result } = renderHook(() => ({ byId: useAlbumById('al1'), recent: useRecentAlbums() }), { wrapper: libraryWrapper(lib) })
    await waitFor(() => expect(result.current.byId?.artistName).toBe('The Band'))
    expect(result.current.recent.map((a) => a.artistName)).toEqual(['The Band'])
  })
})
