import { all, type SagaGenerator } from "typed-redux-saga";
import { Store } from "redux";

import artistSaga from "./artist";
import collectionSaga from "./collection";
import mediaSessionSaga from "./mediaSession";
import wakeLock from "./wakeLock";
import notificationsSaga from "./notifications";
import playerSaga from "./player";
import searchSaga from "./search";
import titleSaga from "./title";
import roomSaga from "./peer/roomSaga";
import scrobbleSaga from "./scrobble";
import radioSaga from "./radio";

function* rootSaga(store: Store): SagaGenerator<void> {
  yield* all([
    artistSaga(),
    collectionSaga(),
    mediaSessionSaga(store),
    wakeLock(),
    notificationsSaga(),
    playerSaga(store),
    searchSaga(),
    titleSaga(),
    roomSaga(store),
    scrobbleSaga(),
    radioSaga(store),
  ]);
}

export default rootSaga;
