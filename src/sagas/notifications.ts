import { takeLatest, call, type SagaGenerator } from 'typed-redux-saga'

import NotificatoinService from '../services/NotificationService'
import * as types from '../constants/ActionTypes'

function* setupNotifications(): SagaGenerator<void> {
  const notificationService = new NotificatoinService()
  yield* call(notificationService.requestPermission)
}

// Binding actions to sagas
function* notificationSaga(): SagaGenerator<void> {
  yield* takeLatest(types.INITIALIZED, setupNotifications)
}

export default notificationSaga
