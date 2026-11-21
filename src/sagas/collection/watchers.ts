import { actionChannel, fork, take, put, type SagaGenerator } from "typed-redux-saga";

import type { NormalizedMedia } from "../../utils/normalizeMedia";
import { saveToDbWorker } from "./workers";
import { getLiveStoreInstance } from "../../stores/livestore/accessor";
import { initializeSettingsAction } from "../../stores/livestore/actions/settings";
import * as types from "../../constants/ActionTypes";
import { createLogger } from "../../utils/logger";

const logger = createLogger({ namespace: "collection-watchers" });

type AddToCollectionAction = { type: typeof types.ADD_TO_COLLECTION; data: Array<NormalizedMedia> };

export function* addToCollectionWatcher(): SagaGenerator<void> {
  const handleChannel = yield* actionChannel<AddToCollectionAction>(types.ADD_TO_COLLECTION);

  while (true) {
    const { data } = yield* take(handleChannel);

    try {
      yield* fork(saveToDbWorker, data);
      yield* take([
        types.SAVE_COLLECTION_FULLFILLED,
        types.SAVE_COLLECTION_FAILED,
      ]);
      yield* put({ type: types.RECEIVE_COLLECTION_FINISHED });
    } catch (error) {
      yield* put({ type: "ADD_TO_COLLECTION_HANDLER_FAILED", error });
    }
  }
}

// Application initialization routines
export function* initializeWatcher(): SagaGenerator<void> {
  while (true) {
    yield* take(types.INITIALIZE);
    
    try {
      logger.info("Starting application initialization...");
      
      // Get LiveStore instance
      const liveStore = getLiveStoreInstance();
      
      if (!liveStore) {
        throw new Error("LiveStore not available");
      }
      
      // Initialize settings via LiveStore (non-blocking)
      logger.debug("Initializing LiveStore settings...");
      yield* fork(() => initializeSettingsAction(liveStore));
      
      // That's it! LiveStore handles:
      // - Database initialization (wa-sqlite)
      // - Schema migrations
      // - Data persistence
      // - Reactive queries
      // Components will load data via LiveStore hooks as needed
      
      // Flip uiStore flags before the action stream so saga consumers and
      // ready-gated UI (JoinRoom) react with the store already settled.
      logger.info("Dispatching INITIALIZED action");
      yield* put({ type: types.INITIALIZED });
      logger.info("Initialization complete");
      
    } catch (error: unknown) {
      logger.error("Initialization failed:", error);
      yield* put({
        type: types.SEND_NOTIFICATION,
        notification: `Failed to initialize: ${error instanceof Error ? error.message : 'Unknown error'}`,
        level: "error",
        duration: 10000
      });
    }
  }
}
