/**
 * Queue module types.
 *
 * `QueueState` is the normalized, raw-row-tolerant shape shared by the
 * resolution functions, transitions, and the async actions. `QueueHeadRow`
 * is the raw head row of the `queue` table (playback state only — the
 * track lists live in `queue_items`), and `QueueItemRow` is one row of
 * `queue_items`.
 */

export interface QueueState {
  trackIds: readonly string[] | string
  randomTrackIds?: readonly string[] | string
  currentPlaying: number | null | undefined
  currentTrackId?: string | null
  shuffle?: boolean
  repeat?: boolean
  /** The Radio extending this queue (CONTEXT.md), or null/absent when none. */
  radio?: RadioState | null
}

/** What a Radio is built from (CONTEXT.md, Seed). */
export interface RadioSeed {
  readonly kind: 'track' | 'artist' | 'album'
  /** Media id for a track seed; artist/album id otherwise. */
  readonly id: string
  readonly label: string
}

/** A Radio: its seed and every track it has put in the queue. */
export interface RadioState {
  readonly seed: RadioSeed
  readonly trackIds: readonly string[]
}

/** Raw `queue` table row (playback head only). */
export interface QueueHeadRow {
  id: string;
  currentPlaying: number | null;
  currentTrackId: string | null;
  shuffle: boolean;
  repeat: boolean;
  /** Shuffle order: indices into the ordered list, as an Int32 LE blob. */
  randomOrder: PermutationBlob | null;
  updatedAt: number | null;
  [key: string]: unknown;
}

/**
 * The stored shuffle permutation: an Int32 LE blob of ordered indices.
 * SQLite hands blob columns back as an `ArrayBuffer`-backed view.
 */
export type PermutationBlob = Uint8Array<ArrayBuffer>

/**
 * The single list materialized as `queue_items` rows. The shuffle order is
 * the head row's `randomOrder` permutation, not a second list.
 */
export const ORDERED_LIST = 'ordered'

/**
 * The `queue_items` columns queue reads select: one track at one position.
 * `list` is a plain text column; only `ORDERED_LIST` rows are written.
 */
export interface QueueItemRow {
  list: string;
  position: number;
  trackId: string;
}

/**
 * A track at a position in the *active* (shuffle-aware) list. Steps commit
 * `position` directly, so it is the active position, not the ordered index.
 */
export interface ActiveRow {
  position: number
  trackId: string
}

// ============================================================================
// Event payload types — mirror the schemas in `events/queue.ts` exactly.
// ============================================================================

export type QueueUpdatedEvent = {
  id: string
  trackIds: readonly string[]
  randomTrackIds?: readonly string[]
  currentPlaying?: number
  shuffle: boolean
  repeat: boolean
}

/**
 * Insert tracks into an existing queue's ordered list at `position` (append
 * when `position` is the list length). Carries only the new tracks; the
 * materializer shifts the following rows in SQL. `currentTrackId` is resolved
 * by the transition, which knows the whole list.
 */
export type QueueTracksInsertedEvent = {
  queueId: string
  position: number
  trackIds: readonly string[]
  currentPlaying?: number
  currentTrackId: string | null
}

/** Remove every occurrence of a track and close the gaps. */
export type QueueTrackRemovedEvent = {
  queueId: string
  trackId: string
  currentPlaying?: number
  currentTrackId: string | null
}

export type QueuePositionChangedEvent = {
  queueId: string
  position: number
  trackId?: string
}

export type QueueRepeatToggledEvent = {
  queueId: string
  repeat: boolean
}

/**
 * Toggle shuffle without rewriting the track lists: the head row alone
 * changes. `randomOrder` is a permutation of ordered-list indices (empty when
 * disabling).
 */
export type QueueShuffleToggledEvent = {
  queueId: string
  shuffle: boolean
  currentPlaying?: number
  randomOrder?: readonly number[]
}

/**
 * Enable shuffle. The order is `shuffledIndices(queue length, seed)`; the
 * event carries the seed instead of the permutation.
 */
export type QueueShuffleSeededEvent = {
  queueId: string
  seed: number
  currentPlaying?: number
}

export type QueueClearedEvent = {
  queueId: string
}

export type RadioTracksAddedEvent = {
  queueId: string
  seed: RadioSeed
  trackIds: readonly string[]
}

export type RadioEndedEvent = {
  queueId: string
}

export type QueueTransitionEvent =
  | QueueUpdatedEvent
  | QueueTracksInsertedEvent
  | QueueTrackRemovedEvent
  | QueuePositionChangedEvent
  | QueueRepeatToggledEvent
  | QueueShuffleToggledEvent
  | QueueShuffleSeededEvent
  | QueueClearedEvent
