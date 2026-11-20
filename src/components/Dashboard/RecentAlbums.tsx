import { I18n, Translate } from 'react-redux-i18n'
import HorizontalSlider from '../HorizontalSlider'
import AlbumCover from '../common/AlbumCover'
import { useRecentAlbums } from '../../stores/livestore/hooks'
import type { AlbumRow } from '../../types/media'

type AlbumWithArtist = AlbumRow & { artistName: string }

const AlbumMediaSlider = ({ mediaItems, title }: { mediaItems: AlbumWithArtist[], title: React.ReactNode }) => {
  if (!mediaItems?.length) {
    return null
  }

  const albumItems = mediaItems.flatMap((album) => {
    if (!album || !album.id || !album.name) return []
    return [
      <AlbumCover
        key={album.id}
        id={album.id}
        name={album.name}
        artistName={album.artistName}
        cover={{
          thumbnailUrl: album.thumbnailUrl || undefined,
          fullUrl: album.thumbnailUrl || undefined
        }}
      />
    ]
  })

  if (!albumItems.length) {
    return null
  }

  return (
    <HorizontalSlider
      title={title}
      items={albumItems}
    />
  )
}

const RecentAlbums = () => {
  const recentAlbums = useRecentAlbums(10)

  if (!recentAlbums.length) {
    return null
  }

  const albumsWithArtists = recentAlbums.map(album => ({
    ...album,
    artistName: album.artistName || I18n.t('common.unknownArtist')
  }))

  return (
    <AlbumMediaSlider
      title={<Translate value="dashboard.recentlyAdded" />}
      mediaItems={albumsWithArtists}
    />
  )
}

export default RecentAlbums 