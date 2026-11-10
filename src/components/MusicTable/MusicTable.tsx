import { AutoSizer, List } from 'react-virtualized'
import { useLocation } from 'react-router-dom'
import * as React from 'react'
import classNames from 'classnames'

import AddNewMediaButton from '../Buttons/AddNewMediaButton'
import ClearQueueButton from '../Buttons/ClearQueueButton'
import PlayAllButton from '../Buttons/PlayAllButton'
import PlayNextButton from '../Buttons/PlayNextButton'
import SaveQueueButton from '../Buttons/SaveQueueButton'
import SongRow from './SongRow'
import Spinner from '../Spinner'
import ToggleMiniQueueButton from '../Buttons/ToggleMiniQueueButton'
import * as types from '../../constants/ActionTypes'
import FilterPanel from '../Collection/FilterPanel'
import { useMediaMapForIds, useQueue, useCurrentPlayingSongId, useFavoriteIds } from '../../stores/livestore/hooks'
import { useUIStore } from '../../stores/uiStore'
import { useDispatch } from 'react-redux'
import { Dispatch } from 'redux'
import type { MediaRow } from '../../types/media'
import type { QueueState } from '../../stores/livestore/queue'

type QueueData = QueueState | null

/** Rows rendered beyond the viewport by react-virtualized's overscan. */
const OVERSCAN_ROWS = 10
/** Grow the data window this many rows before the loaded edge (2x overscan). */
const GROW_AHEAD_OF_ROWS = OVERSCAN_ROWS * 2
/** Rows per media fetch block when MusicTable loads media itself (the queue). */
const MEDIA_BLOCK_ROWS = 50

type Props = {
  error?: string,
  tableIds: Array<string>,
  mediaMap?: Record<string, MediaRow>,  // Optional: Media lookup map for performance
  queue?: QueueData,  // Optional: Queue data to avoid N queries
  disableCurrent?: boolean,
  disableCovers?: boolean,
  disableAddButton?: boolean,
  slim?: boolean,
  /** Live total for the current filter; falls back to the loaded row count. */
  total?: number,
  /** True when the window can grow (more rows beyond the loaded window). */
  hasMore?: boolean,
  /** Called when the user scrolls near the end of the loaded window. */
  onLoadMore?: () => void,
  /** One-shot resolver for ALL ids in the current filter (Play All/Next). */
  resolveAllIds?: () => Promise<string[]>,
}

const Toolbar = ({ 
  isToolbarVisible, 
  isToolbarHidden, 
  handleTransitionEnd, 
  tableIds,
  total,
  actions,
}: {
  isToolbarVisible: boolean,
  isToolbarHidden: boolean,
  handleTransitionEnd: () => void,
  tableIds: Array<string>,
  total?: number,
  actions: React.ReactNode,
}) => {
  const location = useLocation()
  
  return (
      <div
        className={`h-14 p-2 bg-base-200/50 toolbar flex justify-between items-center text-base-content top-15 right-0 z-10 transition-transform duration-100 ${
          isToolbarVisible ? 'translate-y-0' : '-translate-y-full'
        }`}
        style={{ display: isToolbarHidden ? 'none' : 'flex' }}
        onTransitionEnd={handleTransitionEnd}
      >
        <div className='flex items-center gap-4 flex-1'>
          <div className='p-2'>
            #<b>{total ?? tableIds.length}</b>
          </div>
          {location.pathname === '/collection' && (
            <div className='flex-1 max-w-xl'>
              <FilterPanel />
            </div>
          )}
        </div>
        <div className='flex gap-1'>
          {actions}
        </div>
      </div>
    )
  }

const LoadingRow = ({ style, slim }: { style: React.CSSProperties, slim: boolean }) => (
  <div 
    style={style}
    className={classNames(
      'flex items-center px-4 animate-pulse bg-base-200/10',
      {
        'h-20': !slim,
        'h-16': slim
      }
    )}
  >
    {!slim && <div className="w-12 h-12 bg-base-300 rounded mr-4" />} {/* Cover placeholder only if not slim */}
    <div className="flex-1">
      <div className="h-4 bg-base-300 rounded w-1/3 mb-2" /> {/* Title placeholder */}
      <div className="h-3 bg-base-300/70 rounded w-1/4" /> {/* Subtitle placeholder */}
    </div>
    <div className="flex gap-x-2">
      <div key="btn1" className="w-8 h-8 bg-base-300 rounded" /> {/* Button placeholder */}
      <div key="btn2" className="w-8 h-8 bg-base-300 rounded" /> {/* Button placeholder */}
    </div>
  </div>
)

// react-virtualized positions rows through `style`. A mounted row's style can
// change while its song stays the same: outside Chrome, lists taller than
// 1.5M px get compressed offsets, so `top` moves on every scroll. Compare by
// value because the Grid hands out a fresh style object per render while
// scrolling.
const isSameRowStyle = (a: React.CSSProperties, b: React.CSSProperties) =>
  a === b || (
    a.top === b.top &&
    a.left === b.left &&
    a.height === b.height &&
    a.width === b.width &&
    a.position === b.position
  )

// Rows get their song and favorite flag resolved by MusicTable, so a row
// holds no LiveStore subscription. `song` is compared by identity: a reactive
// media update produces a new row object and re-renders that row.
const SongRowItem = React.memo(({
  song,
  queue,
  isCurrent,
  isFavorite,
  style,
  slim,
  mqlMatch,
  dispatch,
  disableAddButton,
  disableCovers,
  visibleIds,
}: {
  song: MediaRow | undefined
  queue: QueueData
  isCurrent: boolean
  isFavorite: boolean
  style: React.CSSProperties
  slim: boolean
  mqlMatch: boolean
  dispatch: Dispatch
  disableAddButton?: boolean
  disableCovers?: boolean
  visibleIds: string[]
}) => {
  if (!song || !song.id) {
    return <LoadingRow style={style} slim={slim} />
  }

  const onClick = () => {
    dispatch({ type: types.PLAY_SONG, songId: song.id, contextIds: visibleIds })
  }

  return (
    <SongRow
      song={song}
      queue={queue ?? undefined}
      isCurrent={isCurrent}
      isFavorite={isFavorite}
      onClick={onClick}
      dispatch={dispatch}
      disableAddButton={disableAddButton}
      disableCovers={disableCovers}
      mqlMatch={mqlMatch}
      slim={slim}
      style={style}
    />
  )
}, (prevProps, nextProps) => {
  return (
    prevProps.song === nextProps.song &&
    isSameRowStyle(prevProps.style, nextProps.style) &&
    prevProps.queue === nextProps.queue &&
    prevProps.isCurrent === nextProps.isCurrent &&
    prevProps.isFavorite === nextProps.isFavorite &&
    prevProps.slim === nextProps.slim &&
    prevProps.mqlMatch === nextProps.mqlMatch &&
    prevProps.disableAddButton === nextProps.disableAddButton &&
    prevProps.disableCovers === nextProps.disableCovers
  )
})

const MusicTable = ({
  error,
  tableIds,
  mediaMap,
  queue: queueProp,
  disableCurrent,
  disableCovers,
  disableAddButton,
  slim,
  total,
  hasMore,
  onLoadMore,
  resolveAllIds,
}: Props) => {
  
  // ContextualMenu reads queue.trackIds / queue.currentPlaying, so the real row
  // must be available. We always subscribe; queueProp (if supplied) wins to let
  // parents share an existing subscription.
  const liveQueueFetched = useQueue('default')
  const liveQueue = queueProp ?? liveQueueFetched
  
  // Get data from LiveStore hooks
  const currentSongId = useCurrentPlayingSongId('default')
  const favoriteIds = useFavoriteIds() // Single query, shared by all rows
  const booting = useUIStore(s => s.bootStatus === 'booting')
  const mqlMatch = useUIStore(s => s.mqlMatch)
  const location = useLocation()
  
  // Get Redux dispatch for features not yet migrated (buttons, actions)
  const dispatch = useDispatch()
  
  const [isToolbarVisible, setIsToolbarVisible] = React.useState(true)
  const lastScrollTopRef = React.useRef(0)
  const [isToolbarHidden, setIsToolbarHidden] = React.useState(false)

  // Media window: without a mediaMap prop (the queue), MusicTable fetches
  // media with one IN query for the blocks of rows around the viewport, instead
  // of one subscription per row. Block-aligned so the query only changes when
  // the viewport crosses a block edge.
  const [mediaBlocks, setMediaBlocks] = React.useState({ first: 0, last: 0 })
  const showRows = React.useCallback((start: number, stop: number) => {
    const first = Math.floor(Math.max(0, start - OVERSCAN_ROWS) / MEDIA_BLOCK_ROWS)
    const last = Math.floor((stop + OVERSCAN_ROWS) / MEDIA_BLOCK_ROWS)
    setMediaBlocks(prev => (prev.first === first && prev.last === last ? prev : { first, last }))
  }, [])
  // Keep the id list's identity while its content is unchanged: the parent
  // may hand a new tableIds array per render, and a new list means a new query.
  const windowIdsRef = React.useRef<string[]>([])
  const nextWindowIds = mediaMap
    ? []
    : tableIds.slice(mediaBlocks.first * MEDIA_BLOCK_ROWS, (mediaBlocks.last + 1) * MEDIA_BLOCK_ROWS)
  if (
    nextWindowIds.length !== windowIdsRef.current.length ||
    nextWindowIds.some((id, i) => id !== windowIdsRef.current[i])
  ) {
    windowIdsRef.current = nextWindowIds
  }
  const windowMediaMap = useMediaMapForIds(windowIdsRef.current)
  const rowMedia = mediaMap ?? windowMediaMap

  // Window growth: react-virtualized reports rendered ranges; grow the data
  // window when the viewport approaches the loaded edge. The threshold is
  // derived from OVERSCAN so the two can't silently desync.
  const handleRowsRendered = React.useCallback(({ overscanStartIndex, overscanStopIndex, stopIndex }: { overscanStartIndex: number, overscanStopIndex: number, stopIndex: number }) => {
    showRows(overscanStartIndex, overscanStopIndex)
    if (hasMore && onLoadMore && stopIndex >= tableIds.length - 1 - GROW_AHEAD_OF_ROWS) onLoadMore()
  }, [showRows, hasMore, onLoadMore, tableIds.length])

  const errors = error && <div>{error}</div>

  // Refs for values that change frequently but shouldn't recreate rowRenderer.
  // Values that rows must re-render for (current song, media, favorites,
  // queue) stay in rowRenderer's deps: a new rowRenderer identity makes the
  // virtualized List re-render the visible rows.
  const tableIdsRef = React.useRef(tableIds)
  tableIdsRef.current = tableIds
  const liveQueueRef = React.useRef(liveQueue)
  liveQueueRef.current = liveQueue

  const rowRenderer = React.useCallback(({
    index,       // Index of row
    key,         // Key for React reconciliation
    style,       // Style object to be applied to row (to position it);
    slim
    // This must be passed through to the rendered row element.
  }: { index: number, key: string, style: React.CSSProperties, slim: boolean }): React.ReactNode => {
    const songId = tableIdsRef.current[index]
    return (
      <SongRowItem
        key={key}
        song={rowMedia[songId]}
        queue={liveQueueRef.current}
        isCurrent={songId === currentSongId}
        isFavorite={favoriteIds.has(songId)}
        style={style}
        slim={slim}
        mqlMatch={mqlMatch}
        dispatch={dispatch}
        disableAddButton={disableAddButton}
        disableCovers={slim || disableCovers}
        visibleIds={tableIdsRef.current}
      />
    )
  // liveQueue is read via liveQueueRef, but it stays in the deps on purpose: a new rowRenderer identity
  // makes the virtualized List re-render visible rows when the queue changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveQueue, rowMedia, favoriteIds, mqlMatch, dispatch, disableAddButton, disableCovers, currentSongId])

  // Stable rowRenderer wrapper that includes slim without creating new function refs
  const slimRef = React.useRef(slim)
  slimRef.current = slim
  const stableRowRenderer = React.useCallback(
    ({ index, key, style }: { index: number, key: string, style: React.CSSProperties }) =>
      rowRenderer({ index, key, style, slim: !!slimRef.current }),
    [rowRenderer]
  )

  // Auto-scroll to the active track on mount and whenever it changes
  // (next/prev/error). The clear-effect below resets scrollToIndex after a
  // short window so user scrolling isn't permanently overridden. tableIds is
  // read through the ref on purpose: the Collection window grows while the
  // user scrolls, and re-running on that would yank them back to the track.
  const [scrollToIndex, setScrollToIndex] = React.useState(-1)
  React.useEffect(() => {
    if (disableCurrent) return
    const idx = tableIdsRef.current.indexOf(currentSongId || '')
    if (idx >= 0) setScrollToIndex(idx)
  }, [currentSongId, disableCurrent])

  const actions = React.useMemo(() => {
    if (location.pathname.match(/\/song\/.*/)) {
      return <ToggleMiniQueueButton />
    }

    switch (location.pathname) {
      case '/queue':
        return (
          <>
            <ClearQueueButton className='btn-sm' />
            <SaveQueueButton className='btn-sm' />
            <PlayAllButton className='btn-sm' mediaIds={tableIds} />
          </>
        )
      case '/collection':
        return (
        <>
          <AddNewMediaButton className='btn-sm' />
          <PlayAllButton className='btn-sm' resolveIds={resolveAllIds} />
          {currentSongId && <PlayNextButton className='btn-sm' resolveIds={resolveAllIds} />}
        </>
      )
      case '/search-results':
        return (
          <>
            <PlayAllButton className='btn-sm' resolveIds={resolveAllIds} />
            {currentSongId && (
              <PlayNextButton
                className='btn-sm'
                resolveIds={resolveAllIds}
              />
            )}
          </>
        )
      default:
        return null
    }
  }, [location.pathname, currentSongId, tableIds, resolveAllIds])

  // Clear scrollToIndex after first render so it doesn't fight with user scrolling
  React.useEffect(() => {
    if (scrollToIndex >= 0) {
      const timer = setTimeout(() => setScrollToIndex(-1), 100)
      return () => clearTimeout(timer)
    }
  }, [scrollToIndex])

  const rowHeight = slim ? 80 : 100
  const handleScroll = React.useCallback(({ clientHeight, scrollHeight, scrollTop }: { clientHeight: number, scrollHeight: number, scrollTop: number }) => {
    // Move the media window in the same update as the Grid's own scroll state,
    // so newly visible rows render with their media instead of a skeleton.
    // scrollTop is compressed when the list exceeds the browser's element
    // size limit; map it back to the real row offset.
    const realHeight = tableIds.length * rowHeight
    const realTop = scrollHeight > clientHeight
      ? scrollTop * (realHeight - clientHeight) / (scrollHeight - clientHeight)
      : 0
    showRows(Math.floor(realTop / rowHeight), Math.ceil((realTop + clientHeight) / rowHeight))

    // If content isn't scrollable, always keep toolbar visible
    if (clientHeight === scrollHeight) {
      setIsToolbarVisible(true)
      setIsToolbarHidden(false)
      return
    }

    const scrollingDown = scrollTop > lastScrollTopRef.current
    lastScrollTopRef.current = scrollTop

    // Only update state when visibility actually changes
    if (scrollingDown) {
      setIsToolbarVisible(prev => prev ? false : prev)
    } else {
      setIsToolbarHidden(false)
      setIsToolbarVisible(prev => prev ? prev : true)
    }
  }, [showRows, tableIds.length, rowHeight])

  const handleTransitionEnd = () => {
    if (!isToolbarVisible) {
      setIsToolbarHidden(true)
    }
  }

  // Early return lives after every hook on purpose: a conditional return
  // placed above a hook changes the hook order when `bootStatus` flips and
  // React throws. Keep it as the last statement before the render.
  if (booting) {
    return (
      <div className={`queue`}>
        <blockquote className='blockquote'>
          <Spinner />
        </blockquote>
      </div>
    )
  }

  return (
    // Column layout so the list gets the height left under the toolbar;
    // AutoSizer measures its parent, and measuring the whole container cut
    // off the last rows while the toolbar was visible.
    <div className='flex flex-col h-full'>
      <Toolbar
        isToolbarVisible={isToolbarVisible}
        isToolbarHidden={isToolbarHidden}
        handleTransitionEnd={handleTransitionEnd}
        tableIds={tableIds}
        total={total}
        actions={actions}
      />
      <div className='flex-1 min-h-0'>
        <AutoSizer className='music-table'>
          {({ height, width }: { height: number, width: number }) => (
            <List
              height={height}
              rowCount={tableIds.length}
              rowHeight={rowHeight}
              rowRenderer={stableRowRenderer}
              width={width}
              overscanRowCount={OVERSCAN_ROWS}
              scrollToIndex={scrollToIndex >= 0 ? scrollToIndex : undefined}
              scrollToAlignment='center'
              onRowsRendered={handleRowsRendered}
              onScroll={handleScroll}
            />
          )}
        </AutoSizer>
      </div>
      {errors}
    </div>
  )
}

export default React.memo(MusicTable)
