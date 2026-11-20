import { describe, it, expect, vi, afterEach } from 'vitest'
import { screen, within, cleanup, waitFor, act } from '@testing-library/react'
import MusicTable from './MusicTable'
import { renderWithProviders } from '../../test-utils/render'
import { createTestMediaList } from '../../test-utils/factories'
import { must } from '../../test-utils/must'
import { createDefaultState } from '../../test-utils/store'
import { useUIStore } from '../../stores/uiStore'
import * as livestoreHooks from '../../stores/livestore/hooks'

// Mock LiveStore hooks since tests provide data via props
vi.mock('../../stores/livestore/store', () => ({
  useAppStore: () => ({ commit: vi.fn() }),
}))

vi.mock('../../stores/livestore/hooks', () => ({
  useMediaMapForIds: vi.fn(() => ({})),
  useQueue: vi.fn(() => null),
  useCurrentPlayingSongId: vi.fn(() => null),
  useIsFavorite: vi.fn(() => false),
  useFavoriteIds: vi.fn(() => new Set()),
}))

vi.mock('../../stores/livestore/actions', () => ({
  toggleFavoriteAction: vi.fn(),
  addToQueueAction: vi.fn(),
  removeFromQueueAction: vi.fn(),
  playAllAction: vi.fn(),
}))

// Mock react-virtualized's AutoSizer
vi.mock('react-virtualized', async () => {
  const actual = await vi.importActual('react-virtualized')
  return {
    ...actual,
    AutoSizer: ({ children }: { children: ({ width, height }: { width: number, height: number }) => React.ReactNode }) => 
      children({ width: 1000, height: 600 })
  }
})

describe('MusicTable', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  const setup = (customProps = {}) => {
    const defaultState = createDefaultState()
    const mediaList = createTestMediaList(2)
    const song1 = must(mediaList[0], 'song1')
    const song2 = must(mediaList[1], 'song2')
    
    // Create mediaMap from test media
    const mediaMap = { song1, song2 }
    
    // Create mock queue
    const mockQueue = {
      trackIds: ['song1', 'song2'],
      currentPlaying: null,
      shuffle: false,
      repeat: false,
      randomTrackIds: []
    }
    
    const defaultProps = {
      tableIds: ['song1', 'song2'],
      mediaMap: mediaMap,
      queue: mockQueue,
      error: '',
      dispatch: vi.fn(),
      app: {
        ready: true,
        backgroundImage: '',
        loading: false,
        sidebarToggled: false,
        showVisuals: false,
        showSpectrum: false,
        mqlMatch: false,
        heightMqlMatch: false,
        displayMiniQueue: false,
        showAddMediaModal: false,
        rightPanelToggled: false
      },
      collection: {
        ...defaultState.collection,
        rows: { song1, song2 }
      }
    }

    const props = { ...defaultProps, ...customProps }
    const initialState = {
      collection: props.collection
    }

    return {
      ...renderWithProviders(<MusicTable {...props} />, { initialState }),
      props,
      mediaList,
      mediaMap,
      mockQueue
    }
  }

  it('renders a table with songs', async () => {
    const { mediaList } = setup()
    
    // Wait for LiveStore to initialize and component to render
    await waitFor(() => {
      expect(screen.queryByText(/LiveStore is loading/)).not.toBeInTheDocument()
    })
    
    // Since we're using react-virtualized, we need to check for grid
    const grid = screen.getByRole('grid')
    expect(grid).toBeInTheDocument()
    
    // Get all song rows
    const rows = screen.getAllByTestId('song-row')
    expect(rows).toHaveLength(mediaList.length)

    // Check each row has the correct content
    rows.forEach((row, index) => {
      const media = must(mediaList[index], `media ${index}`)
      const withinRow = within(row)
      expect(withinRow.getByText(media.title)).toBeInTheDocument()
      expect(withinRow.getByText(media.artistName)).toBeInTheDocument()
      expect(withinRow.getByText(media.albumName)).toBeInTheDocument()
    })
  })

  it('displays error message when provided', async () => {
    setup({ error: 'Test error message' })
    
    // Wait for LiveStore to initialize
    await waitFor(() => {
      expect(screen.queryByText(/LiveStore is loading/)).not.toBeInTheDocument()
    })
    
    expect(screen.getByText('Test error message')).toBeInTheDocument()
  })

  it('handles empty table gracefully', async () => {
    setup({ tableIds: [] })
    
    // Wait for LiveStore to initialize
    await waitFor(() => {
      expect(screen.queryByText(/LiveStore is loading/)).not.toBeInTheDocument()
    })
    
    const grid = screen.getByRole('grid')
    expect(grid).toBeInTheDocument()
    expect(within(grid).queryByRole('row')).not.toBeInTheDocument()
  })

  it('keeps hook order stable when the boot status flips', async () => {
    setup()

    await waitFor(() => {
      expect(screen.queryByText(/LiveStore is loading/)).not.toBeInTheDocument()
    })
    expect(screen.getByRole('grid')).toBeInTheDocument()

    // Flipping bootStatus used to change the number of hooks between renders
    // (the early return sat above the refs/callbacks), which React rejects
    // with "Rendered fewer hooks than expected". Both directions must render.
    act(() => {
      useUIStore.setState({ bootStatus: 'booting' })
    })
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()

    act(() => {
      useUIStore.setState({ bootStatus: 'ready' })
    })
    expect(screen.getByRole('grid')).toBeInTheDocument()
  })

  describe('current track highlight', () => {
    const mockUseCurrent = vi.mocked(livestoreHooks.useCurrentPlayingSongId)
    const isHighlighted = (row: HTMLElement) => row.classList.contains('bg-base-200')

    afterEach(() => {
      mockUseCurrent.mockReturnValue(null)
    })

    it('marks the current song row with bg-base-200', async () => {
      mockUseCurrent.mockReturnValue('song2')
      setup()

      await waitFor(() => {
        expect(screen.getAllByTestId('song-row')).toHaveLength(2)
      })

      const [row1, row2] = screen.getAllByTestId('song-row')
      expect(isHighlighted(must(row1))).toBe(false)
      expect(isHighlighted(must(row2))).toBe(true)
    })

    it('moves the highlight when the active track changes', async () => {
      mockUseCurrent.mockReturnValue('song1')
      const { rerender, props } = setup()

      await waitFor(() => {
        const [row1] = screen.getAllByTestId('song-row')
        expect(isHighlighted(must(row1))).toBe(true)
      })

      mockUseCurrent.mockReturnValue('song2')
      rerender(<MusicTable {...props} />)

      await waitFor(() => {
        const [row1, row2] = screen.getAllByTestId('song-row')
        expect(isHighlighted(must(row1))).toBe(false)
        expect(isHighlighted(must(row2))).toBe(true)
      })
    })

    it('does not highlight any row when no current track', async () => {
      mockUseCurrent.mockReturnValue(null)
      setup()

      await waitFor(() => {
        expect(screen.getAllByTestId('song-row')).toHaveLength(2)
      })

      for (const row of screen.getAllByTestId('song-row')) {
        expect(isHighlighted(row)).toBe(false)
      }
    })
  })

  describe('virtualized scrolling', () => {
    afterEach(() => {
      vi.mocked(livestoreHooks.useMediaMapForIds).mockImplementation(() => ({}))
    })

    const setupLongList = (count: number) => {
      const mediaList = createTestMediaList(count)
      const mediaMap = Object.fromEntries(mediaList.map(m => [m.id, m]))
      const tableIds = mediaList.map(m => m.id)
      setup({ tableIds, mediaMap, queue: { trackIds: tableIds, currentPlaying: null, shuffle: false, repeat: false, randomTrackIds: [] } })
      return mediaList
    }

    // jsdom has no layout, so the grid's scroll offset is driven by hand.
    const controlScrollTop = (grid: HTMLElement) => {
      let scrollTop = 0
      Object.defineProperty(grid, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v } })
      return (to: number) => {
        scrollTop = to
        grid.dispatchEvent(new Event('scroll'))
      }
    }

    it('renders the rows at the scroll offset when a scroll returns to the committed offset before React commits', () => {
      const mediaList = setupLongList(200)
      const scrollTo = controlScrollTop(screen.getByRole('grid'))

      // Both events land before React commits the first one: the list moves
      // down and comes back to where it started (wheel down + up, fling and
      // return). The rows rendered must belong to the final offset (top).
      act(() => {
        scrollTo(3000)
        scrollTo(0)
      })

      expect(screen.getByText(must(mediaList[0]).title)).toBeInTheDocument()
    })

    // Outside Chrome, react-virtualized caps the scrollable height at 1.5M px
    // (jsdom takes that path) and compresses offsets, so a row that stays
    // mounted gets a new `top` on every scroll. 20k rows x 100px = 2M px.
    it.each([
      ['props media (collection)', true],
      ['per-row media lookup (queue)', false],
    ])('keeps mounted rows contiguous while scrolling a compressed list with %s', (_, withMediaMap) => {
      const mediaList = createTestMediaList(20000)
      const mediaMap = Object.fromEntries(mediaList.map(m => [m.id, m]))
      const tableIds = mediaList.map(m => m.id)
      vi.mocked(livestoreHooks.useMediaMapForIds).mockImplementation((ids) => Object.fromEntries(ids.map(id => [id, must(mediaMap[id], id)])))
      setup({ tableIds, mediaMap: withMediaMap ? mediaMap : undefined })
      const scrollTo = controlScrollTop(screen.getByRole('grid'))

      act(() => scrollTo(300000))
      act(() => scrollTo(300400))

      const tops = screen.getAllByTestId('song-row').map(row => parseFloat(row.style.top)).sort((a, b) => a - b)
      const gaps = tops.slice(1).map((top, i) => top - must(tops[i]))
      expect(new Set(gaps)).toEqual(new Set([100]))
    })
  })
})