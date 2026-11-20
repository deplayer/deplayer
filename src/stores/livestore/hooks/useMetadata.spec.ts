import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { libraryWrapper, makeTestLibrary, storeLibraryMedia } from '../../../test-utils/library'
import type { LibraryClient } from '../../library/client'
import { useAlbumsCount, useArtistsCount, useAvailableGenres, useAvailableProviders, useAvailableTypes, useMediaCount } from './useMetadata'

let lib: LibraryClient

beforeEach(async () => {
  lib = await makeTestLibrary()
  await storeLibraryMedia(lib, [
    { id: 'a', title: 'A', genres: ['Rock', 'Jazz'], stream: { subsonic: { service: 'subsonic', uris: [] }, jellyfin: { service: 'jellyfin', uris: [] } } },
    { id: 'b', title: 'B', genres: ['Rock'], type: 'video', stream: { subsonic: { service: 'subsonic', uris: [] } }, artist: { id: 'x', name: 'X' }, album: { id: 'xa', name: 'XA' } },
    { id: 'o', title: 'O', type: 'video', outside: true, stream: { octo: { service: 'octo', uris: [] } } },
  ])
})

const render = <T,>(hook: () => T) => renderHook(hook, { wrapper: libraryWrapper(lib) })

describe('metadata hooks over the library cache', () => {
  it('useAvailableGenres lists distinct genres sorted', async () => {
    const { result } = render(() => useAvailableGenres())
    await waitFor(() => expect(result.current).toEqual(['Jazz', 'Rock']))
  })

  it('useAvailableProviders splits the CSV and skips outside tracks', async () => {
    const { result } = render(() => useAvailableProviders())
    await waitFor(() => expect(result.current).toEqual(['jellyfin', 'subsonic']))
  })

  it('useAvailableTypes lists library types only', async () => {
    const { result } = render(() => useAvailableTypes())
    await waitFor(() => expect(result.current).toEqual(['audio', 'video']))
  })

  it('counts exclude outside tracks', async () => {
    const { result } = render(() => [useMediaCount(), useArtistsCount(), useAlbumsCount()])
    await waitFor(() => expect(result.current).toEqual([2, 2, 2]))
  })

  it('counts are undefined until the library answers, so a full library never looks empty', () => {
    const { result } = render(() => useMediaCount())
    expect(result.current).toBeUndefined()
  })
})
