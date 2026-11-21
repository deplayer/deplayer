import { type Effect, call, put, takeLatest } from 'redux-saga/effects'
import * as types from '../../constants/ActionTypes'
import { getSongByIdFromLiveStore, getSettingsFromLiveStore } from './../selectors'
import MusicbrainzProvider from '../../providers/MusicbrainzProvider'
import LyricsovhProvider from '../../providers/LyricsovhProvider'
import { createLogger } from '../../utils/logger'
import { getLiveStoreInstance } from '../../stores/livestore/accessor'
import { addLyricsAction } from '../../stores/livestore/actions/lyrics'
import { storeMediaAction } from '../../stores/livestore/actions/media'
import { tables } from '../../stores/livestore/schema'
import ProvidersService from '../../services/ProvidersService'
import { IMusicProvider } from '../../providers/IMusicProvider'
import type { MediaRow } from '../../types/media'
import type { NormalizedMedia } from '../../utils/normalizeMedia'

const logger = createLogger({ namespace: 'artist-saga' })

// Simplified artist metadata fetching (no persistence for now)
function* loadMoreArtistSongsFromProvider(action: { type: string; artist: { name: string } }): Generator<Effect, void, unknown> {
  // Clear existing artist metadata first
  yield put({ type: types.CLEAR_ARTIST_METADATA })

  // First dispatch search action to load more songs
  yield put({ type: types.START_SEARCH, searchTerm: action.artist.name, noRedirect: true })

  // Then fetch artist metadata from MusicBrainz
  const settings = getSettingsFromLiveStore()
  const artistName = action.artist.name

  try {
    // Note: Artist metadata persistence removed with PGlite migration
    // Fetch from MusicBrainz directly if enabled
    if (settings.providers.musicbrainz?.enabled) {
      const mbProvider = new MusicbrainzProvider(settings.providers.musicbrainz || {}, 'musicbrainz')
      const artistMetadata = yield call([mbProvider, 'searchArtistInfo'], artistName)
      
      if (artistMetadata) {
        yield put({ type: types.RECEIVE_ARTIST_METADATA, data: artistMetadata })
      }
    }
  } catch (error) {
    logger.error('Failed to fetch artist metadata:', error)
  }
}

export function* fetchSongMetadata(action: { type: string; songId: string }): Generator<Effect, void, unknown> {
  const song = (yield call(getSongByIdFromLiveStore, action.songId)) as MediaRow | null
  if (!song) {
    logger.error('Song not found:', action.songId)
    return
  }

  const liveStore = getLiveStoreInstance()
  if (!liveStore) {
    logger.error('LiveStore not available')
    return
  }

  try {
    // Check if lyrics already exist in LiveStore
    const [storedLyrics] = liveStore.query(tables.lyrics.select().where('mediaId', '=', song.id).limit(1))

    if (storedLyrics?.lyricsText) {
      logger.debug('Found lyrics in LiveStore')
      // Lyrics already exist, no need to dispatch anything - LiveStore hook will update automatically
      return
    }

    logger.debug('No lyrics in LiveStore, fetching from API for song:', song)
    // If not in LiveStore, try to fetch from API
    const mbProvider = new LyricsovhProvider()
    try {
      const response = (yield call([mbProvider, 'searchLyrics'], song)) as { lyrics: string } | null
      logger.debug('API Response:', response)
      
      if (!response || !response.lyrics) {
        throw new Error('No lyrics found in API response')
      }

      // Save to LiveStore
      yield call(() => addLyricsAction(liveStore, song.id, response.lyrics, 'lyrics.ovh'))
      logger.debug('Lyrics saved to LiveStore')
    } catch (apiError: unknown) {
      logger.error('API Error:', apiError)
      // Lyrics fetch failed - component will show "Loading lyrics..." or error state
    }
  } catch (error: unknown) {
    logger.error('Error fetching lyrics:', error)
  }
}

// Fetch songs for an artist from all enabled providers
function* fetchArtistSongsFromProvider(action: { type: string; artist: { name: string } }): Generator<Effect, void, unknown> {
  const artistName = action.artist?.name
  if (!artistName) {
    logger.debug('No artist name provided')
    return
  }

  try {
    const settings = getSettingsFromLiveStore()
    if (!settings?.providers) {
      logger.debug('No providers configured')
      return
    }

    const providersService = new ProvidersService(settings)


    // Call each enabled provider that supports getArtistSongs
    for (const provider of Object.values(providersService.providers) as IMusicProvider[]) {
      if (provider.getArtistSongs) {
        try {
          logger.debug(`Fetching songs for ${artistName} from ${provider.providerKey}`)
          const songs = (yield call([provider, provider.getArtistSongs], artistName)) as NormalizedMedia[] | undefined

          if (songs && songs.length > 0) {
            logger.debug(`Found ${songs.length} songs, merging into LiveStore`)
            yield call(storeMediaAction, songs)
          }
        } catch (error) {
          // Silent failure - just log and continue to next provider
          logger.debug(`Failed to fetch from ${provider.providerKey}:`, error)
        }
      }
    }
  } catch (error) {
    logger.error('Error in fetchArtistSongsFromProvider:', error)
  }
}

// Binding actions to sagas
function* artistSaga(): Generator<Effect, void, unknown> {
  yield takeLatest(types.LOAD_ARTIST, loadMoreArtistSongsFromProvider)
  yield takeLatest(types.FETCH_ARTIST_SONGS, fetchArtistSongsFromProvider)
  yield takeLatest(types.FETCH_LYRICS, fetchSongMetadata)
}

export default artistSaga
