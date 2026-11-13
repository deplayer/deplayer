import { call, takeEvery, takeLatest } from 'redux-saga/effects'
import type { SagaIterator } from 'redux-saga'
import type { Store } from 'redux'
import { queryDb } from '@livestore/livestore'
import { toast } from 'react-toastify'
import { I18n } from 'react-redux-i18n'

import * as types from '../constants/ActionTypes'
import { getLiveStoreInstance } from '../stores/livestore/accessor'
import { tables } from '../stores/livestore/schema'
import { parseSettingsRow, EMPTY_SETTINGS, type SettingsShape } from '../services/settings/shape'
import { RadioController } from '../services/Radio/RadioController'
import { createRadioDeps } from '../services/Radio/RadioService'
import type { RadioSeed } from '../stores/livestore/queue'
import type { State } from '../reducers'

const readSettings = async (): Promise<SettingsShape> => {
  const store = getLiveStoreInstance()
  if (!store) return EMPTY_SETTINGS
  const rows = store.query(queryDb(tables.settings.select().where('id', '=', 'default').limit(1)))
  return parseSettingsRow(rows[0]?.settings)
}

/** Radio and Autoplay: START_RADIO starts one; track starts and idles keep it going. */
function* radioSaga(store: Store): SagaIterator {
  const controller = new RadioController({
    getStore: getLiveStoreInstance,
    getSettings: readSettings,
    makeDeps: createRadioDeps,
    dispatch: (action) => store.dispatch(action),
    notify: (key) => toast.info(I18n.t(key)),
    isPlaying: () => Boolean((store.getState() as State).player?.playing),
  })
  yield takeLatest(types.START_RADIO, function* ({ seed }: { type: string; seed: RadioSeed }) {
    yield call(() => controller.start(seed))
  })
  yield takeEvery(types.TRACK_STARTED, function* () {
    yield call(() => controller.onTrackStarted())
  })
  yield takeEvery(types.PLAYBACK_IDLE, function* ({ reason }: { type: string; reason?: string }) {
    yield call(() => controller.onIdle(reason))
  })
}

export default radioSaga
