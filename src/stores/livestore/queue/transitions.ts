/**
 * Pure queue transition functions.
 *
 * These are the mutation-side domain logic for the playback queue. Each
 * function takes the current queue state (`null` = no queue row) and returns
 * the journal event payload to commit, or `null` when no commit should occur.
 *
 * Purity boundary: imports ONLY from `./types` and `./resolution`. No
 * `events/queue.ts`, no `schema.ts`, no store access. The event payload
 * types in `./types` mirror the schemas in `events/queue.ts` so the module
 * stays decoupled from the LiveStore event factory.
 *
 * Two suspected bugs in the original actions are preserved EXACTLY and are
 * deliberately NOT fixed here (see the per-function comments and the
 * accompanying spec). The point of this refactor is behavior preservation,
 * not behavior change.
 */

import type {
  QueueState,
  QueueUpdatedEvent,
  QueueTracksInsertedEvent,
  QueueTrackRemovedEvent,
  QueuePositionChangedEvent,
  QueueRepeatToggledEvent,
  QueueShuffleToggledEvent,
  QueueShuffleSeededEvent,
  QueueClearedEvent,
} from './types'
import { parseIds, deriveCurrentTrackId, shuffledIndices } from './resolution'

/**
 * Insert into an existing queue. The event carries only the new tracks; the
 * whole list is rebuilt here only to resolve `currentTrackId` exactly as the
 * full-replace event did: with no shuffle order sent, it resolves against
 * the ordered list.
 */
function insertTracks(
  current: QueueState,
  position: number,
  trackIds: readonly string[],
): QueueTracksInsertedEvent {
  const currentIds = parseIds(current.trackIds)
  const nextIds = [...currentIds.slice(0, position), ...trackIds, ...currentIds.slice(position)]
  const currentPlaying = current.currentPlaying ?? undefined
  return {
    queueId: 'default',
    position,
    trackIds,
    currentPlaying,
    // bug #1: the insert clears the shuffle order (see addToQueue), so the
    // current track resolves against the ordered list.
    currentTrackId: deriveCurrentTrackId(nextIds, undefined, currentPlaying, current.shuffle),
  }
}

/**
 * Replace the queue with new tracks, positioned at the first track.
 * The original action does not read the queue before committing, so this
 * transition takes no current state.
 */
export function playAll(trackIds: readonly string[]): QueueUpdatedEvent | null {
  if (trackIds.length === 0) return null
  return {
    id: 'default',
    trackIds,
    currentPlaying: 0,
    shuffle: false,
    repeat: false,
  }
}

/**
 * Append tracks to the end of the queue.
 *
 * SUSPECTED BUG #1 (preserved intentionally): appending to an existing queue
 * clears the stored shuffle order while `shuffle` stays `true` (the insert
 * materializer nulls `randomOrder`). Do NOT "fix" here — the spec locks this in.
 */
export function addToQueue(
  current: QueueState | null,
  trackIds: readonly string[],
): QueueUpdatedEvent | QueueTracksInsertedEvent | null {
  if (trackIds.length === 0) return null

  if (current === null) {
    return {
      id: 'default',
      trackIds,
      currentPlaying: undefined,
      shuffle: false,
      repeat: false,
    }
  }

  // During a Radio, the user's tracks play before the upcoming radio tracks.
  const position = firstUpcomingRadioPosition(current) ?? parseIds(current.trackIds).length
  return insertTracks(current, position, trackIds)
}

/**
 * Append tracks after the very last track, ignoring any Radio (the Radio's
 * own top-up path). Same shuffle-order caveat as addToQueue.
 */
export function appendToEnd(
  current: QueueState | null,
  trackIds: readonly string[],
): QueueUpdatedEvent | QueueTracksInsertedEvent | null {
  if (trackIds.length === 0) return null
  if (current === null) return playAll(trackIds)
  return insertTracks(current, parseIds(current.trackIds).length, trackIds)
}

/**
 * Ordered-list position of the playing track: the persisted currentTrackId
 * when present in the list, else currentPlaying.
 */
function playingOrderedPosition(current: QueueState, ids: readonly string[]): number {
  if (current.currentTrackId) {
    const at = ids.indexOf(current.currentTrackId)
    if (at >= 0) return at
  }
  return current.currentPlaying ?? -1
}

/** Positions after the playing track that hold radio tracks, in order. */
function upcomingRadioPositions(current: QueueState): number[] {
  if (!current.radio) return []
  const ids = parseIds(current.trackIds)
  const radioIds = new Set(current.radio.trackIds)
  const positions: number[] = []
  for (let i = playingOrderedPosition(current, ids) + 1; i < ids.length; i++) {
    const id = ids[i]
    if (id !== undefined && radioIds.has(id)) positions.push(i)
  }
  return positions
}

/** Ordered position of the next radio track still to play, or null. */
export function firstUpcomingRadioPosition(current: QueueState): number | null {
  return upcomingRadioPositions(current)[0] ?? null
}

/** How many radio tracks are still to play after the current one. */
export function upcomingRadioCount(current: QueueState): number {
  return upcomingRadioPositions(current).length
}

/**
 * Insert tracks after the currently-playing track (Play Next).
 * Returns the first inserted track ID for a fresh queue (so the caller can
 * start playback), `null` when appending to an existing queue.
 */
export function addNext(
  current: QueueState | null,
  trackIds: readonly string[],
): { event: QueueUpdatedEvent | QueueTracksInsertedEvent; firstTrackId: string | null } | null {
  if (trackIds.length === 0) return null

  if (current === null) {
    return {
      event: {
        id: 'default',
        trackIds,
        currentPlaying: 0,
        shuffle: false,
        repeat: false,
      },
      firstTrackId: trackIds[0] ?? null,
    }
  }

  const cp = current.currentPlaying
  const insertPosition = cp == null ? 0 : Math.min(cp + 1, parseIds(current.trackIds).length)
  // Same bug #1 site as addToQueue: the shuffle order is cleared.
  return { event: insertTracks(current, insertPosition, trackIds), firstTrackId: null }
}

/**
 * Remove a track from the queue (removes ALL occurrences — current behavior).
 * Commits even when the track was absent (no-op commit), matching the
 * original action which has no absence guard.
 */
export function removeFromQueue(
  current: QueueState | null,
  trackId: string,
): QueueTrackRemovedEvent | null {
  if (current === null) return null

  const newTrackIds = parseIds(current.trackIds).filter((id) => id !== trackId)

  // Clamp currentPlaying DOWN when it now points past the end of the list.
  // currentPlaying is number | null here: readQueue always normalizes it, and
  // the null case is handled by the `!== null` guard (undefined is not
  // distinguishable from null in this narrowing, which is fine for a clamp).
  let newCurrentPlaying: number | null = current.currentPlaying ?? null
  if (newCurrentPlaying !== null && newCurrentPlaying >= newTrackIds.length) {
    newCurrentPlaying = newTrackIds.length > 0 ? newTrackIds.length - 1 : null
  }
  const currentPlaying = newCurrentPlaying ?? undefined

  return {
    queueId: 'default',
    trackId,
    currentPlaying,
    // Removal clears the shuffle order too, so resolve against the ordered list.
    currentTrackId: deriveCurrentTrackId(newTrackIds, undefined, currentPlaying, current.shuffle),
  }
}

/**
 * Clear the entire queue. The original action reads nothing and commits
 * unconditionally, so this takes no state and never returns null.
 */
export function clearQueue(): QueueClearedEvent {
  return { queueId: 'default' }
}

/**
 * Toggle shuffle mode (Spotify-style): the current song keeps playing, only
 * the next/previous navigation order changes. `currentPlaying` is re-indexed
 * to point at the same song in the new order.
 *
 * Enabling emits `QueueShuffleSeeded`: the order is `shuffledIndices(length,
 * seed)`, rebuilt by the materializer, so the event is constant-size and the
 * track rows are not rewritten. Disabling emits a head-only
 * `QueueShuffleToggled` with an empty order.
 *
 * SUSPECTED BUG #2 (preserved intentionally): the ENABLE path anchors the
 * current song on `trackIds[currentPlaying]` (the original order), NOT on the
 * active list. A queue whose `currentPlaying` indexes the shuffled order
 * (already shuffled in a previous session) would anchor on the wrong song
 * when re-enabled. Do NOT "fix" here.
 */
export function toggleShuffle(
  current: QueueState | null,
  shuffle: boolean,
  random: () => number = Math.random,
): QueueShuffleSeededEvent | QueueShuffleToggledEvent | null {
  if (current === null) return null
  const trackIds = parseIds(current.trackIds)
  if (trackIds.length === 0) return null

  if (shuffle) {
    const seed = Math.floor(random() * 2 ** 32)
    const randomOrder = shuffledIndices(trackIds.length, seed)

    let newCurrentPlaying = current.currentPlaying
    if (current.currentPlaying !== null && current.currentPlaying !== undefined) {
      // bug #2: anchor on trackIds[currentPlaying], not the active list.
      const indexInShuffled = randomOrder.indexOf(current.currentPlaying)
      if (indexInShuffled !== -1) {
        newCurrentPlaying = indexInShuffled
      }
    }

    return {
      queueId: 'default',
      seed,
      currentPlaying: newCurrentPlaying ?? undefined,
    }
  }

  // DISABLE SHUFFLE: re-index currentPlaying back into the original order.
  let newCurrentPlaying = current.currentPlaying
  const randomIds = parseIds(current.randomTrackIds)
  if (
    current.currentPlaying !== null &&
    current.currentPlaying !== undefined &&
    randomIds.length > 0
  ) {
    const currentTrackId = randomIds[current.currentPlaying]
    const indexInOriginal = currentTrackId === undefined ? -1 : trackIds.indexOf(currentTrackId)
    if (indexInOriginal !== -1) {
      newCurrentPlaying = indexInOriginal
    }
  }

  return {
    queueId: 'default',
    shuffle: false,
    currentPlaying: newCurrentPlaying ?? undefined,
    randomOrder: [],
  }
}

/**
 * Toggle repeat mode. The original action reads the queue only to warn when it
 * is missing; the event itself is a partial `queueRepeatToggled`.
 */
export function toggleRepeat(
  current: QueueState | null,
  repeat: boolean,
): QueueRepeatToggledEvent | null {
  if (current === null) return null
  return { queueId: 'default', repeat }
}

/**
 * Set the currently-playing position. The original action reads nothing and
 * commits a partial `queuePositionChanged`, so this takes no state and never
 * returns null.
 */
export function setCurrentPlaying(position: number): QueuePositionChangedEvent {
  return { queueId: 'default', position }
}
