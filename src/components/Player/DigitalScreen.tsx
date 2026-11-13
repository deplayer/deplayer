import { I18n } from 'react-redux-i18n'
import { Link } from 'react-router-dom'
import { getDurationStr } from '../../utils/timeFormatter'
import Icon from '../common/Icon'
import { usePlaybackProgress } from '../../stores/playbackProgressStore'

type DigitalScreenProps = {
  duration: number,
  currentPlaying?: {
    id: string,
    title: string,
    artistId?: string,
    artistName?: string
    outside?: boolean
  },
  repeat?: boolean,
  shuffle?: boolean
  /** A Radio is extending the queue. */
  radio?: boolean
}

/** Elapsed time follows every progress tick; the rest of the screen does not. */
const ElapsedTime = () => {
  const playedSeconds = usePlaybackProgress((s) => s.playedSeconds)
  return <>{getDurationStr(playedSeconds * 1000)}</>
}

const DigitalScreen = (props: DigitalScreenProps) => {
  const { duration, currentPlaying, repeat, shuffle, radio } = props;
  
  return (
    <div className='flex w-full items-center relative px-4 md:px-0'>
      {/* Center container with absolute positioning */}
      <div className='absolute inset-0 flex flex-col md:items-center justify-center pointer-events-none'>
        <div className='flex flex-col md:items-center px-4 md:px-0'>
          {currentPlaying && (
            <>
              <Link to={`/song/${currentPlaying.id}`} 
                    className='text-primary hover:text-primary-focus truncate pointer-events-auto text-left md:text-center'>
                <span className='text-lg tracking-widest truncate'>{currentPlaying.title}</span>
                {currentPlaying.outside && (
                  <span data-testid="player-outside-badge" className='badge badge-outline badge-xs ml-2 align-middle'>{I18n.t('radio.outside')}</span>
                )}
              </Link>
              {currentPlaying.outside && (
                <span className='text-base-content/70 truncate uppercase text-sm tracking-widest'>{currentPlaying.artistName || I18n.t('common.unknownArtist')}</span>
              )}
              {currentPlaying.artistId && !currentPlaying.outside && (
                <Link to={`/artist/${currentPlaying.artistId}`} 
                      className='text-base-content/70 hover:text-primary-focus truncate pointer-events-auto uppercase'>
                  <span className='text-sm tracking-widest'>{currentPlaying.artistName || I18n.t('common.unknownArtist')}</span>
                </Link>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right-aligned duration with mode indicators */}
      <div className='ml-auto pl-4 text-primary/60 hover:text-primary/50 hidden md:flex flex-col gap-1 pr-4 mr-3 p-1 border-r border-base-content/20'>
        <div className='digital-font text-right font-bold'>
          <ElapsedTime />
          -{getDurationStr(duration * 1000)}
        </div>
        { (repeat || shuffle || radio) && (
          <div className='flex gap-2 justify-end text-sm digital-font'>
            {radio && (
              <Icon icon='faTowerBroadcast' className='w-3 h-3 glow' />
            )}
            {shuffle && (
              <Icon icon='faRandom' className='w-3 h-3 glow' />
            )}
            {repeat && (
              <Icon icon='faSync' className='w-3 h-3 glow' />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default DigitalScreen 