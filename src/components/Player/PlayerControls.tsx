import { I18n } from 'react-redux-i18n'
import { Dispatch } from 'redux'
import { Location } from 'react-router-dom'
import React from 'react'
import ReactPlayer from 'react-player'
import classNames from 'classnames'
import { CSSTransition } from 'react-transition-group'
import { InPortal, OutPortal, createHtmlPortalNode } from 'react-reverse-portal'
import SpectrumVisualizer from '../SpectrumVisualizer'
import { State as PlayerState } from '../../reducers/player'
import { State as SettingsState } from '../../reducers/settings'
import type { QueueState } from '../../stores/livestore/queue'
import Controls from './Controls'
import Cover from './Cover'
import ProgressBar, { type ProgressBarProps } from './ProgressBar'
import WebtorrentPlayer from './CustomPlayers/WebtorrentPlayer'
import PeerStreamPlayer from './CustomPlayers/PeerStreamPlayer'
import DigitalScreen from './DigitalScreen'
import * as types from '../../constants/ActionTypes'
import PlayerRefService from '../../services/PlayerRefService'
import MediaSessionService from '../../services/MediaSessionService'
import type { MediaRow } from '../../types/media'
import { usePlaybackProgress } from '../../stores/playbackProgressStore'

/** The progress bar is the only part of the bar that follows each progress tick. */
const LiveProgressBar = (props: Omit<ProgressBarProps, 'current' | 'buffered'>) => {
  const playedSeconds = usePlaybackProgress((s) => s.playedSeconds)
  const loadedSeconds = usePlaybackProgress((s) => s.loadedSeconds)
  return <ProgressBar {...props} current={playedSeconds * 1000} buffered={loadedSeconds * 1000} />
}

// Add custom players to ReactPlayer with proper type casting
ReactPlayer.addCustomPlayer(WebtorrentPlayer as unknown as ReactPlayer)
ReactPlayer.addCustomPlayer(PeerStreamPlayer as unknown as ReactPlayer)

interface Props {
  showVisuals: boolean
  showSpectrum: boolean
  audioElement: HTMLAudioElement | null
  mqlMatch: boolean
  queue: QueueState | null
  location: Location
  slim: boolean
  player: PlayerState
  settings: SettingsState
  itemCount: number
  collection: { rows: Record<string, MediaRow> } // Only the current track's row is needed (from LiveStore or Redux)
  dispatch: Dispatch
  playerPortal: ReturnType<typeof createHtmlPortalNode>
  match: {
    params: {
      [key: string]: string
    }
  }
}

interface State {
  timeShown: number;
}

/**
 * PlayerControls is a comprehensive media player interface component that manages audio/video playback
 * and provides user controls. It combines several key features:
 * 
 * Core Features:
 * - Media playback using ReactPlayer with support for both audio and video
 * - Transport controls (play/pause, previous, next)
 * - Progress bar showing playback position and buffering status
 * - Dynamic display of current track information (title, artist)
 * - Volume control
 * 
 * Advanced Features:
 * - Portal-based rendering for flexible positioning of video content
 * - Fullscreen mode with auto-hiding controls
 * - Audio visualization support
 * - Custom player support for WebTorrent and PeerStream playback
 * - Automatic track progression
 * 
 * Layout:
 * - Main player container with progress bar at the top
 * - Cover art display
 * - Track information (title + artist) with links to detailed views
 * - Control buttons (prev, play/pause, next)
 * - Optional video display area when playing video content
 * 
 * The component uses portals to manage video content positioning, allowing the video
 * to be rendered in a different part of the DOM while maintaining playback control.
 * This is particularly useful for fullscreen and picture-in-picture modes.
 */

class PlayerControls extends React.Component<Props, State> {
  private playerRef: React.RefObject<ReactPlayer | null>;
  public state: State = {
    timeShown: 0,
  };

  constructor(props: Props) {
    super(props);
    this.playerRef = React.createRef();
  }

  componentDidMount(): void {
    PlayerRefService.getInstance().setPlayerRef(this.playerRef)
  }

  componentDidUpdate(prevProps: Props): void {
    const { queue, collection, settings } = this.props
    const currentPlaying = queue?.currentPlaying
    const currentTrackId = queue?.currentTrackId

    // Audio cleanup is owned by the player saga (commands.ts stopAllPlayback).
    // This lifecycle only handles non-playback concerns.

    const trackChanged = prevProps.queue?.currentPlaying !== currentPlaying

    // Show notification for track changes if enabled
    if (trackChanged && currentTrackId) {
      const currentTrack = collection.rows[currentTrackId]
      if (currentTrack && settings.settings.app.notifications?.enabled && 
          settings.settings.app.notifications?.showTrackChanges) {
        this.showTrackNotification(currentTrack)
      }
    }
  }

  componentWillUnmount(): void {
    PlayerRefService.getInstance().setPlayerRef(null)
  }

  showTrackNotification = (track: MediaRow): void => {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return
    }

    const options: NotificationOptions = {
      body: `${track.artistName || I18n.t('common.unknownArtist')} - ${track.albumName || I18n.t('common.unknownAlbum')}`,
      icon: track.cover?.thumbnailUrl || track.cover?.fullUrl,
      silent: true,
      tag: 'now-playing',
      requireInteraction: false
    }

    new Notification(track.title || 'Unknown Title', options)
  }

  showErrorNotification = (error: string): void => {
    const { settings } = this.props
    if (!('Notification' in window) || Notification.permission !== 'granted' || 
        !settings.settings.app.notifications?.enabled || 
        !settings.settings.app.notifications?.showErrors) {
      return
    }

    const options: NotificationOptions = {
      body: error,
      icon: '/icons/error.png',
      tag: 'player-error',
      requireInteraction: true
    }

    new Notification('Playback Error', options)
  }

  handleError = (error: Error): void => {
    const { dispatch } = this.props
    const errorMessage = error.message || 'An error occurred during playback'
    
    this.showErrorNotification(errorMessage)
    
    dispatch({
      type: types.SEND_NOTIFICATION,
      notification: 'notifications.player.error',
      error: errorMessage
    })
  }

  toggleFullscreen = (): void => {
    const videoElement = this.playerRef.current?.getInternalPlayer()
    if (videoElement && videoElement instanceof HTMLVideoElement) {
      if (!document.fullscreenElement) {
        videoElement.requestFullscreen().catch(err => {
          console.error('Error attempting to enable fullscreen:', err)
        })
        this.props.dispatch({ type: types.TOGGLE_FULL_SCREEN, value: true })
      } else {
        document.exitFullscreen()
        this.props.dispatch({ type: types.TOGGLE_FULL_SCREEN, value: false })
      }
    }
  }

  playPause = (): void => {
    this.props.dispatch({ type: types.PLAYBACK_TOGGLE_REQUESTED })
  }

  onPlay = (): void => {
    this.props.dispatch({ type: types.START_PLAYING })
    // Sync media session playback state
    MediaSessionService.getInstance().setPlaybackState('playing')
  }

  onPause = (): void => {
    this.props.dispatch({ type: types.PAUSE_PLAYING })
    // Sync media session playback state
    MediaSessionService.getInstance().setPlaybackState('paused')
  }

  onSeekChange = (value: number | number[]): void => {
    const seekValue = Array.isArray(value) ? value[0] : value;
    if (seekValue === undefined) return
    // seekValue is in milliseconds, convert to seconds for the player
    const seekSeconds = seekValue / 1000;
    usePlaybackProgress.getState().setPlayed(seekSeconds)
    this.playerRef.current?.seekTo(seekSeconds)
  }

  onProgress = (state: { played: number; loaded: number; playedSeconds: number; loadedSeconds: number }): void => {
    if (this.props.player.fullscreen && this.state.timeShown > 2) {
      this.props.player.showPlayer && this.props.dispatch({ type: types.HIDE_PLAYER })
      this.setState({ timeShown: 0 })
    } else if (this.props.player.fullscreen) {
      this.setState({ timeShown: this.state.timeShown + 1 })
    } else {
      !this.props.player.showPlayer && this.props.dispatch({ type: types.SHOW_PLAYER })
    }

    if (this.props.player.errorCount) {
      this.props.dispatch({ type: types.CLEAR_PLAYER_ERRORS })
    }

    usePlaybackProgress.getState().setProgress(state.playedSeconds, state.loadedSeconds)

    const internal = this.playerRef.current?.getInternalPlayer()
    const playbackRate = internal instanceof HTMLMediaElement ? internal.playbackRate : 1
    MediaSessionService.getInstance().setPositionState(this.props.player.duration, state.playedSeconds, playbackRate)
  }

  onDuration = (duration: number): void => {
    this.props.dispatch({ type: types.SET_PLAYER_DURATION, value: duration })
  }

  onReady = (): void => {
    PlayerRefService.getInstance().notifyAudioElementChanged()
  }

  // Play prev song of the player list
  playPrev = (): void => {
    this.props.dispatch({ type: types.PLAY_PREV })
  }

  // Play next song of the player list
  playNext = (): void => {
    // Force player playing refresh
    this.props.dispatch({ type: types.PLAY_NEXT })
  }

  resetPlayedSeconds = (): void => {
    this.props.dispatch({ type: types.SET_PLAYER_PLAYED_SECONDS, value: 0 })
  }

  saveTrackPlayed = (songId: string): void => {
    this.props.dispatch({ type: types.SONG_PLAYED, songId })
  }

  onError = (e: Error): void => {
    console.error(e)
    this.props.dispatch({ type: types.PLAY_ERROR, error: e.message })
  }

  showPlayer = (): void => {
    if (!this.props.player.showPlayer) {
      this.props.dispatch({ type: types.SHOW_PLAYER })
    }
  }

  onSeekMouseUp = (value: number | number[]): void => {
    if (typeof value === 'number') {
      this.playerRef.current?.seekTo(value / 1000);
    }
  }

  render(): React.ReactNode {
    const {
      duration,
      volume
    } = this.props.player

    const currentPlayingId = this.props.queue?.currentTrackId
    const { streamUri } = this.props.player
    
    // DEFENSIVE: Don't unmount player if audio is still playing
    // This prevents flickering during state transitions (e.g., shuffle toggle)
    if (!currentPlayingId && !streamUri) {
      return null
    }

    const currentPlaying = currentPlayingId 
      ? this.props.collection.rows[currentPlayingId]
      : undefined

    // If we have no media info but audio is playing, show minimal player
    if (!currentPlaying && !streamUri) {
      return null
    }

    const playerClassnames = classNames({
      'react-player': true,
      'fullscreen': this.props.player.fullscreen
    })

    // Show controls only if player is shown
    const showControls = this.props.player.showPlayer

    const songFinder = currentPlayingId && this.props
      .location
      .pathname
      .match(new RegExp(`/song/${currentPlayingId}`))

    // Default to audio type if currentPlaying is not available (during transitions)
    const mediaType = currentPlaying?.type || 'audio'
    
    const config = {
      file: {
        forceAudio: mediaType === 'audio',
        attributes: {
          id: 'react-player-internal',
          className: mediaType === 'video' ? 'video-element' : 'audio-element',
          crossOrigin: 'anonymous'
        }
      }
    }

    if (mediaType === 'audio') {
      config.file.attributes['crossOrigin'] = 'anonymous'
    }

    const showFullscreen = this.props.showVisuals || mediaType === 'video'
    const playerControlsClassnames = classNames({
      'flex': true,
      'justify-between': true,
      'items-center': true,
      'flex-col': true,
      'bg-base-200': true,
      'backdrop-blur': this.props.player.fullscreen
    })

    const internalPlayer = this.props.audioElement

    return (
      <React.Fragment>
        <div id="player" style={{ gridArea: 'player' }} className='before:content-[""] before:absolute before:inset-0 before:blur-sm before:bg-base-200/70'>
          <InPortal node={this.props.playerPortal}>
            <ReactPlayer
              key={currentPlayingId || 'no-track'}
              id="react-player"
              pip
              fullscreen={this.props.player.fullscreen ? "true" : "false"}
              className={playerClassnames}
              ref={this.playerRef}
              url={streamUri || undefined}
              playing={false}  // Never declaratively — playback is imperative via PlayerRefService
              onClick={this.playPause}
              onDoubleClick={() => {
                this.props.dispatch({ type: types.TOGGLE_FULL_SCREEN })
              }}
              onMouseMove={this.showPlayer}
              volume={volume / 100}
              muted={false}
              onPlay={this.onPlay}
              onPause={this.onPause}
              onEnded={() => {
                this.resetPlayedSeconds()
                this.playNext()
                if (currentPlayingId) {
                  this.saveTrackPlayed(currentPlayingId)
                }
              }}
              config={config}
              onReady={this.onReady}
              onError={this.handleError}
              onProgress={this.onProgress}
              onDuration={this.onDuration}
              progressInterval={1000}
              width={'100%'}
              height={'100%'}
              controls={mediaType === 'video'}
            />
          </InPortal>
          {!songFinder && mediaType === 'video' && (
            <div id='player-portal' className="background-video left-0 right-0 top-0 botton-0 absolute bg-handler">
              <OutPortal
                className={`player-portal background-video left-0 right-0 top-0 botton-0 absolute ${mediaType === 'video' && 'bg-handler'}`}
                node={this.props.playerPortal}
              />
            </div>
          )}
          {showControls &&
            <div className='player-container' style={{ gridArea: 'player', zIndex: 101 }}>
              <CSSTransition
                classNames="player"
                style={{ zIndex: 102 }}
                appear={true}
                timeout={{ enter: 500, exit: 500, appear: 500 }}
                enter={true}
                exit={true}
              >
                <div key='player-controls' className={playerControlsClassnames} style={{ zIndex: 103 }}>
                  <div className='absolute w-full md:top-0 pointer-events-none' style={{ zIndex: 151 }}>
                    <LiveProgressBar
                      total={duration * 1000}
                      dispatch={this.props.dispatch}
                      onChange={this.onSeekChange}
                      onAfterChange={this.onSeekMouseUp}
                    />
                  </div>
                  <div className='flex flex-initial items-center justify-between min-w-0 max-w-full w-full' style={{ zIndex: 150 }}>
                    <Cover song={currentPlaying} />
                    <div className='flex justify-between items-center w-full'>
                      <div className='flex w-full'>
                        <DigitalScreen
                          duration={duration}
                          currentPlaying={currentPlaying}
                          repeat={this.props.queue?.repeat}
                          shuffle={this.props.queue?.shuffle}
                          radio={Boolean(this.props.queue?.radio)}
                        />
                        {(internalPlayer && this.props.showSpectrum) && (
                          <div className='mr-4 hidden md:block'>
                            <SpectrumVisualizer
                              width={100}
                              height={40}
                              capColor={'red'}
                              capHeight={2}
                              meterWidth={2}
                              meterCount={40}
                              playerRef={internalPlayer}
                              meterColor={[
                                { stop: 0, color: '#f00' },
                                { stop: 0.5, color: '#0CD7FD' },
                                { stop: 1, color: '#ecc94b' }
                              ]}
                              gap={1}
                            />
                          </div>
                        )}
                      </div>
                      <div className='player-tools flex justify-center items-center'>
                        <Controls
                          mqlMatch={this.props.mqlMatch}
                          playPrev={this.playPrev}
                          isPlaying={this.props.player.playing}
                          playPause={this.playPause}
                          playNext={this.playNext}
                          showFullscreen={showFullscreen}
                          toggleFullscreen={this.toggleFullscreen}
                        />
                        <div className='w-16'>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </CSSTransition>
            </div>
          }
        </div>
      </React.Fragment>
    )
  }
}

export default PlayerControls
