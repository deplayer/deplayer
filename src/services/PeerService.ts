import { Dispatch } from "redux";
import { Room, ActionSender, DataPayload, JsonValue, selfId } from "trystero";
import * as types from "../constants/ActionTypes";
import type { MediaRow } from "../types/media";
import { State as CollectionState } from "../reducers/collection";
import { MediaFileService } from "./MediaFileService";
import { writeFile } from "@happy-js/happy-opfs";
import PlayerRefService from "./PlayerRefService";
import { PeerStreamSeam } from './PeerStreamSeam';
import { createLogger } from "../utils/logger";
import { getLiveStoreInstance } from "../stores/livestore/accessor";
import { addMediaBulkAction } from "../stores/livestore/actions/media";
import { resolveCurrentPlayingSongId } from '../stores/livestore/queue';
import { NormalizedMedia } from "../utils/normalizeMedia";

const logger = createLogger({ namespace: "PeerService" });

function omitKeys<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
  const copy: Partial<T> = { ...obj };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}

/**
 * Convert received peer wire data into NormalizedMedia.
 * Peer data may have nested artist/album objects (legacy IMedia shape).
 */
interface PeerMediaData {
  id?: string;
  title: string;
  artistId?: string;
  albumId?: string;
  artistName?: string;
  albumName?: string;
  artist?: { id?: string; name?: string };
  album?: { id?: string; name?: string; thumbnailUrl?: string; year?: number | null };
  type?: 'audio' | 'video';
  duration?: number;
  track?: number | null;
  discNumber?: number | null;
  stream?: Record<string, { service: string; uris: Array<{ uri: string }> }>;
  cover?: { thumbnailUrl: string; fullUrl: string } | null;
  genres?: string[];
  externalId?: string | null;
  shareUrl?: string | null;
  filePath?: string | null;
}

function peerDataToNormalized(media: PeerMediaData): NormalizedMedia {
  return {
    media: {
      id: media.id || 'unknown',
      title: media.title,
      // Peer-shared tracks are the peer's library tracks.
      outside: false,
      artistId: media.artistId || media.artist?.id || 'unknown',
      albumId: media.albumId || media.album?.id || 'unknown',
      artistName: media.artistName || media.artist?.name || 'Unknown Artist',
      albumName: media.albumName || media.album?.name || 'Unknown Album',
      type: media.type || 'audio',
      duration: media.duration || 0,
      playCount: 0,
      track: media.track ?? null,
      discNumber: media.discNumber ?? null,
      stream: media.stream || {},
      cover: media.cover || null,
      genres: media.genres || [],
      externalId: media.externalId ?? null,
      shareUrl: media.shareUrl ?? null,
      filePath: media.filePath ?? null,
      genresFlat: (media.genres || []).join(','),
      providersFlat: Object.keys(media.stream || {}).join(','),
    },
    artist: {
      id: media.artistId || media.artist?.id || 'unknown',
      name: media.artistName || media.artist?.name || 'Unknown Artist',
    },
    album: {
      id: media.albumId || media.album?.id || 'unknown',
      name: media.albumName || media.album?.name || 'Unknown Album',
      artistId: media.artistId || media.artist?.id || 'unknown',
      thumbnailUrl: media.album?.thumbnailUrl || media.cover?.thumbnailUrl || null,
      year: media.album?.year ?? null,
    },
  }
}

// Interfaces
export interface PeerStatus {
  currentSong?: string;
  username: string;
  peerId: string;
  isPlaying: boolean;
  media?: MediaRow;
  roomCode: string;
  streaming: boolean;
}

interface RoomState {
  room: Room;
  sendMediaRequest: ActionSender<DataPayload>;
  sendUsername: ActionSender<DataPayload>;
  sendMediaFile: ActionSender<DataPayload>;
  sendRealtimeStream: ActionSender<DataPayload>;
  notifyCurrentPlayingToRoom: ActionSender<DataPayload>;
  peers: Map<string, DataPayload>;
  currentStream?: MediaStream;
}

export default class PeerService {
  private static instance: PeerService | null = null;
  private config = { appId: "deplayer-p2p" };
  private readonly dispatchFn: Dispatch;
  private username: string = "";
  rooms: Map<string, RoomState> = new Map();
  collection: CollectionState | null;

  // Singleton getter
  static getInstance(
    dispatch: Dispatch,
    collection: CollectionState
  ): PeerService {
    if (!PeerService.instance) {
      PeerService.instance = new PeerService(dispatch);
    }
    PeerService.instance.collection = collection;
    return PeerService.instance;
  }

  private constructor(dispatch: Dispatch) {
    if (typeof dispatch !== "function") {
      throw new Error("dispatch must be a function");
    }
    this.dispatchFn = dispatch;
    this.collection = null;
  }

  // CLIENT METHODS
  // -------------

  /**
   * Client initiates joining a room
   */
  async joinWithCode(roomCode: string, username: string) {
    this.username = username;
    this.dispatchFn({
      type: types.JOIN_ROOM_REQUESTED,
      payload: {
        roomCode,
        username,
        config: this.config,
      },
    });
  }

  /**
   * Client requests media stream from a peer in a specific room
   */
  requestSongFile = async (peerId: string, media: MediaRow, roomCode: string) => {
    const roomState = this.rooms.get(roomCode);
    if (!roomState) return;

    roomState.sendMediaRequest({ peerId, mediaId: media.id! });
  };

  private handleMediaDownloadRequest = async (
    roomCode: string,
    streamData: DataPayload
  ) => {
    logger.info("Handling media download request", streamData);
    const mediaId = (streamData as { mediaId: string }).mediaId;
    const media = this.collection?.rows[mediaId];
    if (!media) {
      logger.error("Media not found", mediaId);
      return;
    }

    return await this.processMediaRequest(media, roomCode);
  };

  // HELPER METHODS
  // -------------
  setupCommunicationChannels(room: Room, roomCode: string) {
    // Set up communication channels
    const [sendMediaRequest, getMedia] = room.makeAction("media");
    const [sendMediaFile, getMediaFile] = room.makeAction("stream");
    const [sendRealtimeStream, getRealtimeStream] = room.makeAction("realtime");
    const [notifyCurrentPlayingToRoom, getCurrentPlaying] =
      room.makeAction("playing");
    const [sendUsername, getUsername] = room.makeAction("username");

    // Create room state
    const roomState: RoomState = {
      room,
      sendMediaRequest,
      sendUsername,
      sendMediaFile,
      sendRealtimeStream,
      notifyCurrentPlayingToRoom,
      peers: new Map(),
    };

    // Store room state
    this.rooms.set(roomCode, roomState);

    // Bind handlers with room context
    getMedia((data) => this.handleMediaDownloadRequest(roomCode, data));
    getMediaFile((data, _peerId, metadata) => {
      this.receiveMediaFile(data, _peerId, metadata);
    });
    getRealtimeStream((data, peerId) => {
      this.receiveRealtimeStreamFromHost(data, peerId);
    });
    getUsername((data, peerId) => this.receiveUsername(data, peerId, roomCode));
    getCurrentPlaying((data, peerId) => {
      this.handleCurrentPlaying(data, peerId);
    });

    // Set up peer event handlers
    this.setupPeerEventHandlers(room, roomCode);

    return roomState;
  }

  private handleCurrentPlaying = (data: DataPayload, peerId: string) => {
    this.dispatchFn({
      type: types.SET_PEER_CURRENT_PLAYING,
      payload: {
        data,
        peerId,
      },
    });
  };

  private receiveRealtimeStreamFromHost = (
    data: DataPayload,
    peerId: string
  ) => {
    const mediaElement = PlayerRefService.getInstance().getCurrentMedia();
    const roomCode = (data as { roomCode: string; requesterId: string }).roomCode;
    const roomState = this.rooms.get(roomCode);

    if (!roomState || !mediaElement?.captureStream) {
      logger.warn(
        "Cannot capture stream: Media element or captureStream not supported",
        mediaElement
      );
      return;
    }

    try {
      // Get the current playing media from the host's collection
      const currentPlayingId = resolveCurrentPlayingSongId(getLiveStoreInstance);

      if (!currentPlayingId) {
        logger.warn("No media currently playing in host");
        return;
      }

      const hostMedia = this.collection?.rows[currentPlayingId];

      if (!hostMedia) {
        logger.warn("No media currently playing in host");
        return;
      }

      // Create new stream
      const mediaStream = mediaElement.captureStream(30);

      // Store the stream reference and add it
      roomState.currentStream = mediaStream;
      roomState.room.addStream(mediaStream, (data as { roomCode: string; requesterId: string }).requesterId, {
        media: hostMedia,
      } as unknown as JsonValue);

      this.dispatchFn({
        type: types.SET_HOST_STREAMING_STATUS,
        peerId,
      });

      // Listen for media element changes to update stream
      const onMediaChange = () => {
        logger.info("Media element changed, updating stream");
        if (!mediaElement.captureStream) return;
        const updatedPlayingId = resolveCurrentPlayingSongId(getLiveStoreInstance);

        if (!updatedPlayingId) {
          logger.warn("No media currently playing in host after change");
          return;
        }

        const updatedMedia = this.collection?.rows[updatedPlayingId];

        if (!updatedMedia) {
          logger.warn("No media currently playing in host after change");
          return;
        }

        logger.info("Creating new stream for updated media");
        // Create new stream
        const newStream = mediaElement.captureStream(30);

        // Update the stream
        roomState.currentStream = newStream;
        roomState.room.addStream(newStream, (data as { roomCode: string; requesterId: string }).requesterId, {
          media: updatedMedia,
        } as unknown as JsonValue);

        PeerStreamSeam.getInstance().setStream(newStream);

        // Dispatch current playing update with a new URL to trigger component update
        this.dispatchFn({
          type: types.SET_CURRENT_PLAYING,
          songId: updatedMedia.id,
          url: `peer://${selfId}/${updatedMedia.id}?t=${Date.now()}`,
          media: updatedMedia,
        });
      };

      // Remove existing listener if any
      mediaElement.element.removeEventListener("loadedmetadata", onMediaChange);
      // Add new listener
      mediaElement.element.addEventListener("loadedmetadata", onMediaChange);
    } catch (error) {
      logger.error("Error capturing media stream:", error);
    }
  };

  private receiveUsername = (
    data: DataPayload,
    peerId: string,
    roomCode: string
  ) => {
    const username = data as { username: string };

    this.dispatchFn({
      type: types.PEER_SET_USERNAME,
      peer: { peerId, username: username.username, roomCode },
    });

    this.dispatchFn({
      type: types.SEND_NOTIFICATION,
      notification: `${username.username} joined the room ${roomCode}`,
      level: "info",
    });
  };

  private receiveMediaFile = async (
    data: DataPayload,
    _peerId: string,
    metadata: JsonValue | undefined
  ) => {
    if (!data || !metadata) return;

    const media = (metadata as { media: MediaRow }).media;

    const songFsUri = `/${media.id}`;
    await writeFile(songFsUri, data as ArrayBuffer);
    const modifiedMedia = {
      ...media,
      stream: {
        ...media.stream,
        opfs: {
          service: "opfs",
          uris: [{ uri: `opfs:///${media.id}` }],
        },
      },
    };

    // Add shared media to LiveStore
    try {
      const liveStore = getLiveStoreInstance();
      if (liveStore) {
        await addMediaBulkAction(liveStore, [peerDataToNormalized(modifiedMedia)]);
        logger.info("Added P2P shared media to LiveStore:", media.title);
      } else {
        logger.warn("LiveStore not available, P2P media not persisted");
      }
    } catch (error) {
      logger.error("Failed to add P2P shared media to LiveStore:", error);
    }
    
    this.dispatchFn({
      type: types.SEND_NOTIFICATION,
      notification: `${this.username} shared ${media.title}`,
    });
  };

  private setupPeerEventHandlers(room: Room, roomCode: string) {
    room.onPeerJoin((peerId) => {
      const roomState = this.rooms.get(roomCode);
      if (roomState && roomState.sendUsername) {
        roomState.sendUsername({ peerId, username: this.username });
      }

      this.dispatchFn({
        type: types.PEER_JOINED,
        peer: { peerId, isPlaying: false, roomCode },
      });
    });

    room.onPeerLeave((peerId) => {
      this.dispatchFn({
        type: types.PEER_LEFT,
        peer: { peerId, isPlaying: false, roomCode },
      });
    });
  }

  sendRealtimeStream = async (roomCode: string) => {
    const roomState = this.rooms.get(roomCode);
    if (!roomState) return;

    // Set up one-time stream handler
    const streamHandler = async (
      stream: MediaStream,
      _peerId: string,
      metadata: JsonValue
    ) => {
      logger.info("Received peer stream with metadata", metadata);

      // Update the peer stream reference
      PeerStreamSeam.getInstance().setStream(stream);

      const media = (metadata as { media?: MediaRow & { createdAt?: unknown; updatedAt?: unknown } })?.media;
      if (!media) return;

      const mediaWithoutDates = omitKeys(media, ["createdAt", "updatedAt"]);
      const fixedMedia = {
        ...mediaWithoutDates,
        stream: {
          peer: {
            uris: [{ uri: `peer://${selfId}/${media.id}` }],
            service: "peer",
          },
        },
      };

      // Add peer-streamed media to LiveStore
      try {
        const liveStore = getLiveStoreInstance();
        if (liveStore) {
          await addMediaBulkAction(liveStore, [peerDataToNormalized(fixedMedia)]);
          logger.info("Added P2P stream media to LiveStore:", media.title);
        } else {
          logger.warn("LiveStore not available, P2P stream media not persisted");
        }
      } catch (error) {
        logger.error("Failed to add P2P stream media to LiveStore:", error);
      }

      // Set current playing
      this.dispatchFn({
        type: types.SET_CURRENT_PLAYING,
        songId: fixedMedia.id,
        url: `peer://${selfId}/${fixedMedia.id}?t=${Date.now()}`,
        media: fixedMedia,
      });
    };

    // Set up the stream handler
    roomState.room.onPeerStream(streamHandler);

    // Send stream request
    return roomState.sendRealtimeStream({
      requesterId: selfId,
      roomCode,
    } as JsonValue);
  };

  private async processMediaRequest(media: MediaRow, roomCode: string) {
    const mediaFile = await MediaFileService.getMediaFile(media);
    const roomState = this.rooms.get(roomCode);

    if (!mediaFile || !roomState) {
      logger.error("Could not process media request", {
        mediaFile,
        roomState,
      });
      return null;
    }

    const fixedMedia = omitKeys(media as MediaRow & { updatedAt: string }, ["stream", "updatedAt"]);

    logger.info("Sending stream", mediaFile, fixedMedia);

    roomState.sendMediaFile(mediaFile, null, {
      media: fixedMedia,
    } as unknown as JsonValue);

    return mediaFile;
  }

  // PUBLIC GETTERS
  // -------------

  getPeers = (roomCode: string): DataPayload[] => {
    const roomState = this.rooms.get(roomCode);
    return roomState ? Array.from(roomState.peers.values()) : [];
  };

  getAllPeers = (): DataPayload[] => {
    const allPeers: DataPayload[] = [];
    for (const roomState of this.rooms.values()) {
      allPeers.push(...Array.from(roomState.peers.values()));
    }
    return allPeers;
  };

  getRooms = (): string[] => {
    // This method can be removed as rooms will be accessed from Redux state
    return Array.from(this.rooms.keys());
  };

  generateShareCode = (): string => {
    return Math.random().toString(36).substring(2, 8);
  };
}
