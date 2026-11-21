import { I18n } from 'react-redux-i18n'
import { takeLatest, type SagaGenerator } from 'typed-redux-saga'

import type { MediaRow } from '../types/media'
import * as types from '../constants/ActionTypes'

function setDocumentTitle({ media }: { type: string; media: MediaRow }): void {
  if (media.title) {
    const artistName = media.artistName || I18n.t('common.unknownArtist')
    document.title = `${media.title} - ${artistName}`
  }
}

// Binding actions to sagas
function* titleSaga(): SagaGenerator<void> {
  yield* takeLatest(types.TRACK_STARTED, setDocumentTitle)
}

export default titleSaga
