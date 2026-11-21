import { takeEvery, put, call, type SagaGenerator } from "typed-redux-saga";
import { joinRoom } from "trystero/nostr";
import * as types from "../../constants/ActionTypes";
import PeerService from "../../services/PeerService";
import type { Dispatch, Store } from "redux";
import type { State as CollectionState } from "../../reducers/collection";

interface JoinRoomAction {
  type: typeof types.JOIN_ROOM_REQUESTED;
  payload: { roomCode: string; username: string; config: { appId: string } };
}

function* handleJoinRoom(
  store: Store,
  action: JoinRoomAction
): SagaGenerator<void> {
  const { roomCode, username, config } = action.payload;

  try {
    const room = yield* call(joinRoom, config, roomCode);
    const peerService = PeerService.getInstance(store.dispatch, store.getState().collection);

    console.log("About to setup communication channels...");
    try {
      yield* call(peerService.setupCommunicationChannels.bind(peerService), room, roomCode);
    } catch (setupError: unknown) {
      console.error("Setup communication channels failed:", setupError);
      throw setupError;
    }
    console.log("Joined room", roomCode);

    yield* put({
      type: types.SEND_NOTIFICATION,
      notification: `Joined room #${roomCode}`,
      level: "success",
      duration: 1000,
    });

    yield* put({
      type: types.JOIN_ROOM_SUCCESS,
      payload: { roomCode, username },
    });
  } catch (error: unknown) {
    yield* put({
      type: types.JOIN_ROOM_FAILED,
      error: true,
      payload: error instanceof Error ? error.message : String(error),
    });
  }
}

interface LeaveRoomAction {
  type: typeof types.LEAVE_ROOM_REQUESTED;
  payload: { roomCode: string };
}

/**
 * Disconnect from the room (the live trystero room is held by PeerService,
 * not Redux), then drop it and its peers from the store. A room restored
 * from persisted state without a live connection is just dropped.
 */
export function* handleLeaveRoom(
  store: { dispatch: Dispatch; getState: () => { collection: CollectionState } },
  action: LeaveRoomAction
): SagaGenerator<void> {
  const { roomCode } = action.payload;

  try {
    const peerService = PeerService.getInstance(store.dispatch, store.getState().collection);
    yield* call(peerService.leaveRoom, roomCode);
    yield* put({ type: types.REMOVE_ROOM, room: roomCode });
    yield* put({ type: types.RESET_PEER_STATUS, roomCode });
    yield* put({ type: types.LEAVE_ROOM_SUCCESS });
  } catch (error: unknown) {
    yield* put({
      type: types.LEAVE_ROOM_FAILED,
      error: true,
      payload: error instanceof Error ? error.message : String(error),
    });
  }
}

export default function* roomSaga(store: Store): SagaGenerator<void> {
  yield* takeEvery(types.JOIN_ROOM_REQUESTED, handleJoinRoom, store);
  yield* takeEvery(types.LEAVE_ROOM_REQUESTED, handleLeaveRoom, store);
}
