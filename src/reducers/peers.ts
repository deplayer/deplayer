import { PeerStatus } from "../services/PeerService";
import * as types from "../constants/ActionTypes";

export interface State {
  peers: Record<string, Record<string, PeerStatus>>;
}

const initialState: State = {
  peers: {},
};

interface UpdatePeerStatusAction {
  type: typeof types.UPDATE_PEER_STATUS;
  data: PeerStatus;
  peerId: string;
  roomCode: string;
}

interface SetUsernameAction {
  type: typeof types.PEER_SET_USERNAME;
  peer: PeerStatus;
}

interface JoinRoomAction {
  type: typeof types.PEER_JOINED;
  peer: PeerStatus;
}

interface LeaveRoomAction {
  type: typeof types.PEER_LEFT;
  peer: PeerStatus;
}

interface SetStreamingPeerAction {
  type: typeof types.SET_STREAMING_PEER;
  peerId: string;
}

interface PeerStatusReceivedAction {
  type: typeof types.PEER_STATUS_RECEIVED;
  payload: { data: PeerStatus; peerId: string; roomCode: string };
}

interface SetPeerCurrentPlayingAction {
  type: typeof types.SET_PEER_CURRENT_PLAYING;
  payload: { data: PeerStatus; peerId: string; roomCode: string };
}

interface ResetPeerStatusAction {
  type: typeof types.RESET_PEER_STATUS;
  roomCode: string;
}

export default function peers(
  state = initialState,
  action:
    | UpdatePeerStatusAction
    | SetUsernameAction
    | JoinRoomAction
    | LeaveRoomAction
    | SetStreamingPeerAction
    | PeerStatusReceivedAction
    | SetPeerCurrentPlayingAction
    | ResetPeerStatusAction
): State {
  switch (action.type) {
    case types.UPDATE_PEER_STATUS:
      if (!action.data.roomCode) {
        return state;
      }
      return {
        ...state,
        peers: {
          ...state.peers,
          [action.data.roomCode]: {
            ...(state.peers[action.data.roomCode] || {}),
            [action.peerId]: action.data,
          },
        },
      };
    case types.PEER_SET_USERNAME: {
      const { peerId, username, roomCode } = action.peer;
      return {
        ...state,
        peers: {
          ...state.peers,
          [roomCode]: {
            ...(state.peers[roomCode] || {}),
            // The username can arrive before any status for this peer; seed the
            // required fields with the same falsy values the partial entry had.
            [peerId]: {
              peerId,
              roomCode,
              isPlaying: false,
              streaming: false,
              ...state.peers[roomCode]?.[peerId],
              username,
            },
          },
        },
      };
    }
    case types.PEER_JOINED:
      return {
        ...state,
        peers: {
          ...state.peers,
          [action.peer.roomCode]: {
            ...(state.peers[action.peer.roomCode] || {}),
            [action.peer.peerId]: action.peer,
          },
        },
      };
    case types.PEER_LEFT: {
      const roomPeers = state.peers[action.peer.roomCode] || {};
      const remainingPeers = Object.fromEntries(
        Object.entries(roomPeers).filter(([id]) => id !== action.peer.peerId)
      );
      return {
        ...state,
        peers: {
          ...state.peers,
          [action.peer.roomCode]: remainingPeers,
        },
      };
    }
    case types.RESET_PEER_STATUS: {
      const otherRooms = Object.fromEntries(Object.entries(state.peers).filter(([roomCode]) => roomCode !== action.roomCode));
      return { ...state, peers: otherRooms };
    }
    case types.PEER_STATUS_RECEIVED:
      return {
        ...state,
        peers: {
          ...state.peers,
          [action.payload.roomCode]: {
            ...(state.peers[action.payload.roomCode] || {}),
            [action.payload.peerId]: action.payload.data,
          },
        },
      };
    case types.SET_PEER_CURRENT_PLAYING:
      return {
        ...state,
        peers: {
          ...state.peers,
          [action.payload.data.roomCode]: {
            ...(state.peers[action.payload.data.roomCode] || {}),
            [action.payload.peerId]: action.payload.data,
          },
        },
      };

    case types.SET_STREAMING_PEER: {
      const foundPeer = Object.values(state.peers)
        .flatMap((roomPeers) => Object.values(roomPeers))
        .find((peer) => peer.peerId === action.peerId);

      if (!foundPeer) {
        return state;
      }

      return {
        ...state,
        peers: {
          ...state.peers,
          [foundPeer.roomCode]: {
            ...state.peers[foundPeer.roomCode],
            [action.peerId]: { ...foundPeer, streaming: true },
          },
        },
      };
    }

    default:
      return state;
  }
}
