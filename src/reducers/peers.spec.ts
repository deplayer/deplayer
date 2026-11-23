import { describe, expect, it } from "vitest";
import * as types from "../constants/ActionTypes";
import type { PeerStatus } from "../services/PeerService";
import reducer, { type State } from "./peers";

const peer = (overrides: Partial<PeerStatus> = {}): PeerStatus => ({
  username: "alice",
  peerId: "peer-1",
  isPlaying: false,
  roomCode: "ROOM-A",
  streaming: false,
  ...overrides,
});

const peerIn = (state: State, room: string, id: string): PeerStatus =>
  state.peers[room]![id]!;

describe("peers reducer", () => {
  it("adds a peer to a room on PEER_JOINED, keeping peers of other rooms", () => {
    const existing: State = { peers: { "ROOM-B": { "peer-9": peer({ peerId: "peer-9", roomCode: "ROOM-B", username: "bob" }) } } };
    const state = reducer(existing, { type: types.PEER_JOINED, peer: peer() });
    expect(peerIn(state, "ROOM-A", "peer-1")).toEqual(peer());
    expect(peerIn(state, "ROOM-B", "peer-9").username).toBe("bob");
  });

  it("removes only the leaving peer from its room on PEER_LEFT", () => {
    const state: State = {
      peers: {
        "ROOM-A": {
          "peer-1": peer(),
          "peer-2": peer({ peerId: "peer-2", username: "carol" }),
        },
        "ROOM-B": { "peer-9": peer({ peerId: "peer-9", roomCode: "ROOM-B" }) },
      },
    };
    const next = reducer(state, { type: types.PEER_LEFT, peer: peer({ peerId: "peer-2" }) });
    expect(Object.keys(next.peers["ROOM-A"]!)).toEqual(["peer-1"]);
    expect(peerIn(next, "ROOM-B", "peer-9")).toBeDefined();
  });

  it("seeds the required fields when PEER_SET_USERNAME arrives before any status", () => {
    const next = reducer(undefined, {
      type: types.PEER_SET_USERNAME,
      peer: { peerId: "peer-1", username: "alice", roomCode: "ROOM-A" } as PeerStatus,
    });
    expect(peerIn(next, "ROOM-A", "peer-1")).toEqual({
      peerId: "peer-1",
      roomCode: "ROOM-A",
      isPlaying: false,
      streaming: false,
      username: "alice",
    });
  });

  it("keeps the existing status and only overwrites the username on PEER_SET_USERNAME", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer({ isPlaying: true, currentSong: "song-x" }) } } };
    const next = reducer(state, {
      type: types.PEER_SET_USERNAME,
      peer: { peerId: "peer-1", username: "renamed", roomCode: "ROOM-A" } as PeerStatus,
    });
    expect(peerIn(next, "ROOM-A", "peer-1").username).toBe("renamed");
    expect(peerIn(next, "ROOM-A", "peer-1").isPlaying).toBe(true);
    expect(peerIn(next, "ROOM-A", "peer-1").currentSong).toBe("song-x");
  });

  it("ignores UPDATE_PEER_STATUS when the status carries no roomCode", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer() } } };
    const next = reducer(state, {
      type: types.UPDATE_PEER_STATUS,
      data: peer({ roomCode: "" }),
      peerId: "peer-1",
      roomCode: "",
    });
    expect(next).toBe(state);
  });

  it("stores the peer status under its room on UPDATE_PEER_STATUS, merging into the room", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer() } } };
    const next = reducer(state, {
      type: types.UPDATE_PEER_STATUS,
      data: peer({ peerId: "peer-2", username: "dave", isPlaying: true, roomCode: "ROOM-A" }),
      peerId: "peer-2",
      roomCode: "ROOM-A",
    });
    expect(peerIn(next, "ROOM-A", "peer-2").isPlaying).toBe(true);
    expect(peerIn(next, "ROOM-A", "peer-1")).toBeDefined();
  });

  it("stores the received status on PEER_STATUS_RECEIVED keyed by room and peer", () => {
    const next = reducer(undefined, {
      type: types.PEER_STATUS_RECEIVED,
      payload: { data: peer({ isPlaying: true }), peerId: "peer-1", roomCode: "ROOM-A" },
    });
    expect(peerIn(next, "ROOM-A", "peer-1").isPlaying).toBe(true);
  });

  it("replaces the peer entry on SET_PEER_CURRENT_PLAYING", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer() } } };
    const next = reducer(state, {
      type: types.SET_PEER_CURRENT_PLAYING,
      payload: { data: peer({ currentSong: "song-y", isPlaying: true }), peerId: "peer-1", roomCode: "ROOM-A" },
    });
    expect(peerIn(next, "ROOM-A", "peer-1").currentSong).toBe("song-y");
    expect(peerIn(next, "ROOM-A", "peer-1").isPlaying).toBe(true);
  });

  it("marks the streaming peer across rooms on SET_STREAMING_PEER and leaves others untouched", () => {
    const state: State = {
      peers: {
        "ROOM-A": { "peer-1": peer({ streaming: false }) },
        "ROOM-B": { "peer-9": peer({ peerId: "peer-9", roomCode: "ROOM-B", streaming: false }) },
      },
    };
    const next = reducer(state, { type: types.SET_STREAMING_PEER, peerId: "peer-9" });
    expect(peerIn(next, "ROOM-B", "peer-9").streaming).toBe(true);
    expect(peerIn(next, "ROOM-A", "peer-1").streaming).toBe(false);
  });

  it("returns the same state on SET_STREAMING_PEER when the peer is unknown", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer() } } };
    const next = reducer(state, { type: types.SET_STREAMING_PEER, peerId: "ghost" });
    expect(next).toBe(state);
  });

  it("drops only the reset room on RESET_PEER_STATUS", () => {
    const state: State = {
      peers: {
        "ROOM-A": { "peer-1": peer() },
        "ROOM-B": { "peer-9": peer({ peerId: "peer-9", roomCode: "ROOM-B" }) },
      },
    };
    const next = reducer(state, { type: types.RESET_PEER_STATUS, roomCode: "ROOM-A" });
    expect(next.peers["ROOM-A"]).toBeUndefined();
    expect(peerIn(next, "ROOM-B", "peer-9")).toBeDefined();
  });

  it("returns the state unchanged for unknown actions", () => {
    const state: State = { peers: { "ROOM-A": { "peer-1": peer() } } };
    expect(reducer(state, { type: "NOPE" } as never)).toBe(state);
  });
});
