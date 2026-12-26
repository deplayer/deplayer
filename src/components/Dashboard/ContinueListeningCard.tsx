import { I18n } from 'react-redux-i18n'
import { Link } from 'react-router-dom'
import { useDispatch } from 'react-redux'
import CoverImage from '../MusicTable/CoverImage'
import Button from '../common/Button'
import Icon from '../common/Icon'
import DashboardCard from './DashboardCard'
import * as types from '../../constants/ActionTypes'
import { useRecentlyPlayed } from '../../stores/livestore/hooks'

const ContinueListeningCard = () => {
  const recentlyPlayed = useRecentlyPlayed(1)
  const dispatch = useDispatch()
  const song = recentlyPlayed[0]

  if (!song) return null

  return (
    <DashboardCard title={I18n.t('dashboard.continueListening')} icon="faPlay">
      <div className="flex items-center gap-4">
        <Link to={`/song/${song.id}`} className="w-16 h-16 flex-shrink-0">
          <CoverImage
            cover={song.cover || undefined}
            size="thumbnail"
            albumName={song.albumName || ''}
          />
        </Link>
        <div className="flex-1 min-w-0">
          <Link to={`/song/${song.id}`}>
            <p className="font-medium truncate">{song.title}</p>
            <p className="text-sm opacity-70 truncate">
              {song.artistName || I18n.t('common.unknownArtist')} – {song.albumName || I18n.t('common.unknownAlbum')}
            </p>
          </Link>
        </div>
        <Button
          onClick={() => dispatch({ type: types.PLAY_SONG, songId: song.id })}
          className="btn-circle btn-primary btn-sm"
          aria-label={I18n.t('player.play')}
        >
          <Icon icon="faPlay" />
        </Button>
      </div>
    </DashboardCard>
  )
}

export default ContinueListeningCard
