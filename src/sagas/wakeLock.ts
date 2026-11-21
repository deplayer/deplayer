import { takeLatest, call, select, type SagaGenerator } from 'typed-redux-saga'

import WakeLock from '../services/wakeLock'
import logger from '../utils/logger'
import * as types from '../constants/ActionTypes'
import { getPlayer } from './selectors'

// Handling START_PLAYING saga
function* startWakeLock(): SagaGenerator<void> {
  const player = yield* select(getPlayer)

  if (player.playing) {
    try {
      yield* call(WakeLock.requestWakeLock)
    } catch (e) {
      logger.log('error setting WakeLock', e)
    }
  }
}

// Handling START_PLAYING saga
function* stopWakeLock(): SagaGenerator<void> {
  const player = yield* select(getPlayer)

  if (!player.playing) {
    try {
      yield* call(WakeLock.releaseWakeLock)
    } catch (e) {
      logger.log('error disabling WakeLock', e)
    }
  }
}


// Binding actions to sagas
function* wakeLockSaga(): SagaGenerator<void> {
  yield* takeLatest(types.START_PLAYING, startWakeLock)
  yield* takeLatest(types.PAUSE_PLAYING, stopWakeLock)
  yield* takeLatest(types.STOP_PLAYING, stopWakeLock)
}

export default wakeLockSaga
