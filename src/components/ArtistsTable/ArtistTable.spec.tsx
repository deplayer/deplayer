import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ArtistTable from './ArtistTable'
import { createTestArtist } from '../../test-utils/factories'

vi.mock('react-virtualized', async () => {
  const actual = await vi.importActual('react-virtualized')
  return {
    ...actual,
    AutoSizer: ({ children }: { children: ({ width, height }: { width: number, height: number }) => React.ReactNode }) =>
      children({ width: 1000, height: 600 }),
  }
})

vi.mock('react-redux-i18n', () => ({ Translate: ({ value }: { value: string }) => value }))

const artist = createTestArtist({ id: 'a1', name: 'Lonely Artist' })

vi.mock('../../stores/livestore/hooks', () => ({
  useArtistsMap: () => ({ [artist.id]: artist }),
  // Sparse: the artist has no in-library tracks (or the media query hasn't landed yet).
  useSongsByArtist: () => ({}),
  useMediaCount: () => 1,
  useSettings: () => ({ providers: {} }),
}))

describe('ArtistTable', () => {
  afterEach(cleanup)

  it('renders an artist that has no entry in songsByArtist with a zero count', () => {
    render(<MemoryRouter><ArtistTable /></MemoryRouter>)
    const row = screen.getByText('Lonely Artist').closest('.artist-row') as HTMLElement
    expect(row).toHaveTextContent('0')
  })
})
