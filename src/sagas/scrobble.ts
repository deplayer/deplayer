import { takeEvery } from 'redux-saga/effects'
import type { SagaIterator } from 'redux-saga'

import * as types from '../constants/ActionTypes'
import type { MediaRow } from '../types/media'
import { ScrobbleTracker } from '../services/Subsonic/ScrobbleTracker'
import { scrobbleTrack } from '../services/Subsonic/subsonicApi'
import { usePlaybackProgress } from '../stores/playbackProgressStore'

/**
 * Reports plays to the track's Subsonic Provider: now playing on start,
 * played once it counts (ScrobbleTracker). Lets Octo's radio learn and keeps
 * server play counts current. Failures are logged, never surfaced.
 */
function* scrobbleSaga(): SagaIterator {
  const tracker = new ScrobbleTracker((media, submission) => {
    scrobbleTrack(media, submission).catch((error) => console.warn('[scrobble] failed:', error))
  })
  usePlaybackProgress.subscribe((state) => tracker.progress(state.playedSeconds))
  yield takeEvery(types.TRACK_STARTED, ({ media }: { type: string; media: MediaRow }) => tracker.start(media))
}

export default scrobbleSaga
