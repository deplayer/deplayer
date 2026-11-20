import { AutoSizer, List, Grid } from 'react-virtualized'
import { useState } from 'react'
import { Translate } from 'react-redux-i18n'

import ArtistRow from './ArtistRow'
import ArtistGridItem from './ArtistGridItem'
import Button from '../common/Button'
import Icon from '../common/Icon'
import EmptyState from '../common/EmptyState/index'
import { getEmptyStateFallback, collectionStep, searchStep } from '../common/EmptyState/emptyStateFallback'
import { useArtistsMap, useSongsByArtist, useMediaCount } from '../../stores/livestore/hooks'
import { useSettings } from '../../stores/livestore/hooks'
import { useUIStore } from '../../stores/uiStore'

interface GridProps {
  rowIndex: number
  columnIndex: number
  key: string
  style: React.CSSProperties
}

// songsByArtist is sparse: no key for an artist with no library tracks, or before the media query lands.
const NO_SONGS: string[] = []

const ArtistTable = () => {
  // Get data from LiveStore hooks
  const artistsMap = useArtistsMap()
  const songsByArtist = useSongsByArtist()
  const liveSettings = useSettings()
  const sidebarToggled = useUIStore(s => s.sidebarToggled)
  const mqlMatch = useUIStore(s => s.mqlMatch)
  
  // PERF: Use count hook instead of loading entire library
  const mediaCount = useMediaCount()
  
  const [isGridView, setIsGridView] = useState(false)
  
  const tableIds = Object.keys(artistsMap)
  // Unknown while the library loads: not empty, so no empty-state flash.
  const hasCollectionItems = mediaCount !== 0
  const hasSearchableProviders = liveSettings?.providers ? 
    Object.values(liveSettings.providers).some((provider: unknown) => (provider as Record<string, unknown>)?.enabled) :
    false

  const { action: fallbackAction, description: fallbackDescription } = getEmptyStateFallback([
    collectionStep(hasCollectionItems),
    searchStep(hasSearchableProviders),
  ])

  if (!tableIds.length) {
    return (
      <EmptyState
        icon="faUser"
        title="message.noArtists"
        description={fallbackDescription || 'message.addSongsToSeeArtists'}
        action={fallbackAction}
      />
    )
  }

  const rowRenderer = (props: { index: number, key: string, style: React.CSSProperties }): React.ReactNode => {
    const artistId = tableIds[props.index]
    const artist = artistId ? artistsMap[artistId] : undefined
    if (!artist) return null

    return (
      <ArtistRow
        key={props.key}
        artist={artist}
        songs={songsByArtist[artist.id] ?? NO_SONGS}
        style={props.style}
      />
    )
  }

  const gridRenderer = (props: GridProps): React.ReactNode => {
    const artistId = tableIds[props.rowIndex * 4 + props.columnIndex]
    if (!artistId) return null
    
    const artist = artistsMap[artistId]
    if (!artist) return null
    return (
      <ArtistGridItem
        key={props.key}
        artist={artist}
        songs={songsByArtist[artist.id] ?? NO_SONGS}
        style={props.style}
      />
    )
  }

  const correctSidebarWidth = (sidebarToggled && mqlMatch) ? 1 : 0
  const columnCount = Math.floor((window.innerWidth / 240) - correctSidebarWidth)
  const columnWidth = 240
  const rowHeight = 280
  const rowCount = Math.ceil(tableIds.length / columnCount)

  return (
    <div className='collection z-10'>
      <div className="flex justify-end mb-4 px-4">
        <Button
          transparent
          onClick={() => setIsGridView(!isGridView)}
          className="flex items-center"
        >
          <Icon icon={isGridView ? 'faList' : 'faGrip'} className="mr-2" />
          <Translate value={isGridView ? 'buttons.listView' : 'buttons.gridView'} />
        </Button>
      </div>

      <AutoSizer className='artists-table'>
        {({ height, width }: { height: number, width: number }) => (
          isGridView ? (
            <Grid
              className='flex w-full justify-center'
              cellRenderer={gridRenderer}
              columnCount={columnCount}
              columnWidth={columnWidth}
              height={height}
              rowCount={rowCount}
              rowHeight={rowHeight}
              width={width}
              overscanRowCount={2}
            />
          ) : (
            <List
              height={height}
              rowCount={tableIds.length || 0}
              rowHeight={50}
              rowRenderer={rowRenderer}
              width={width}
              overscanRowCount={6}
              recomputeRowHeights
            />
          )
        )}
      </AutoSizer>
      <div className="table-status">
        Total items: <b>{tableIds.length}</b>
      </div>
    </div>
  )
}

export default ArtistTable
