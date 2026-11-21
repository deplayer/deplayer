import { call, type SagaGenerator } from 'typed-redux-saga'
import { readMedia } from '../stores/library/reads'
import { getLibrary } from '../stores/library/instance'
import { getLiveStoreInstance } from '../stores/livestore/accessor'
import { tables } from '../stores/livestore/schema'
import type { State } from '../reducers'
import type { MediaRow } from '../types/media'
import { EMPTY_SETTINGS, parseSettingsRow } from '../services/settings/shape'
import type { SettingsShape } from '../services/settings/shape'

/**
 * Get settings from LiveStore (synchronous read).
 * Use this in sagas instead of select(getSettings)
 */
export function getSettingsFromLiveStore(): SettingsShape {
  const liveStore = getLiveStoreInstance()
  if (!liveStore) {
    console.warn('LiveStore not available, returning default settings')
    return EMPTY_SETTINGS
  }
  
  const [row] = liveStore.query(tables.settings.select().where('id', '=', 'default').limit(1))
  return parseSettingsRow(row?.settings)
}

/**
 * Get media by ID from the Library cache.
 * Use this in sagas instead of select(getSongById, id)
 */
export function* getSongByIdFromLiveStore(songId: string): SagaGenerator<MediaRow | null> {
  return yield* call(readMedia, getLibrary(), songId)
}

/**
 * Get current playing song from LiveStore.
 * Uses the shared readQueue + resolveCurrentSongId so the saga and the
 * PlaybackController resolve the same track.
 */
export function* getCurrentSongFromLiveStore(): SagaGenerator<MediaRow | null> {
  const liveStore = getLiveStoreInstance()
  if (!liveStore) {
    console.warn('LiveStore not available')
    return null
  }

  const { readQueue, resolveCurrentSongId } = yield* call(() => import('../stores/livestore/queue'))

  const queue = yield* call(() => readQueue(liveStore))
  if (!queue) return null

  const currentId = resolveCurrentSongId(queue)
  if (!currentId) return null

  return yield* call(getSongByIdFromLiveStore, currentId)
}

/**
 * Get song background image URL from LiveStore
 * Use this in sagas instead of select(getSongBg)
 */
export function* getSongBgFromLiveStore(): SagaGenerator<string> {
  const song = yield* call(getCurrentSongFromLiveStore)
  return song?.cover?.fullUrl || ''
}

// Legacy Redux selectors were deleted during the LiveStore migration;
// the *FromLiveStore generators above are the only LiveStore read path.

export const getPlayer = (state: State): State['player'] => state.player
