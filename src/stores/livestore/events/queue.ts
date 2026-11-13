import { Events, Schema } from '@livestore/livestore'

/**
 * Queue Domain Events
 * 
 * These events represent operations on the playback queue
 */

export const queueEvents = {
  /**
   * Replaces the whole queue (play all, first tracks into an empty queue).
   * Edits to an existing queue use the incremental events below.
   */
  queueUpdated: Events.synced({
    name: 'v1.QueueUpdated',
    schema: Schema.Struct({
      id: Schema.String,
      trackIds: Schema.Array(Schema.String),
      randomTrackIds: Schema.optional(Schema.Array(Schema.String)),
      currentPlaying: Schema.optional(Schema.Number),
      shuffle: Schema.Boolean,
      repeat: Schema.Boolean,
    }),
  }),

  /**
   * Tracks inserted into an existing queue at `position` (append when
   * `position` is the list length). Carries only the new track ids, so adding
   * an album to a 60k queue no longer re-sends and rewrites the whole list.
   */
  queueTracksInserted: Events.synced({
    name: 'v1.QueueTracksInserted',
    schema: Schema.Struct({
      queueId: Schema.String,
      position: Schema.Number,
      trackIds: Schema.Array(Schema.String),
      currentPlaying: Schema.optional(Schema.Number),
      currentTrackId: Schema.NullOr(Schema.String),
    }),
  }),

  /** Every occurrence of a track removed from the queue. */
  queueTrackRemoved: Events.synced({
    name: 'v1.QueueTrackRemoved',
    schema: Schema.Struct({
      queueId: Schema.String,
      trackId: Schema.String,
      currentPlaying: Schema.optional(Schema.Number),
      currentTrackId: Schema.NullOr(Schema.String),
    }),
  }),

  /**
   * Fired when the queue is cleared
   */
  queueCleared: Events.synced({
    name: 'v1.QueueCleared',
    schema: Schema.Struct({
      queueId: Schema.String,
    }),
  }),

  /**
   * Fired when repeat mode is toggled
   */
  queueRepeatToggled: Events.synced({
    name: 'v1.QueueRepeatToggled',
    schema: Schema.Struct({
      queueId: Schema.String,
      repeat: Schema.Boolean,
    }),
  }),

  /**
   * Fired when shuffle mode is toggled.
   *
   * Touches the head row only: `randomOrder` is a permutation of ordered-list
   * indices, so a 60k-track queue toggles in one row write instead of
   * rewriting every track row.
   */
  queueShuffleToggled: Events.synced({
    name: 'v1.QueueShuffleToggled',
    schema: Schema.Struct({
      queueId: Schema.String,
      shuffle: Schema.Boolean,
      currentPlaying: Schema.optional(Schema.Number),
      randomOrder: Schema.optional(Schema.Array(Schema.Number)),
    }),
  }),

  /**
   * Shuffle enabled. The materializer derives the order from `seed` and the
   * queue length (`shuffledIndices`), so the event is constant-size.
   * QueueShuffleToggled still disables shuffle and replays older events.
   */
  queueShuffleSeeded: Events.synced({
    name: 'v1.QueueShuffleSeeded',
    schema: Schema.Struct({
      queueId: Schema.String,
      seed: Schema.Number,
      currentPlaying: Schema.optional(Schema.Number),
    }),
  }),

  /**
   * Fired when the currently playing position changes
   */
  /**
   * Radio tracks were placed in the queue (the list edit itself is a
   * separate QueueUpdated/QueueTracksInserted in the same commit). Starts
   * the Radio with `seed` when none is active, else adds to it.
   */
  radioTracksAdded: Events.synced({
    name: 'v1.RadioTracksAdded',
    schema: Schema.Struct({
      queueId: Schema.String,
      seed: Schema.Struct({
        kind: Schema.Literal('track', 'artist', 'album'),
        id: Schema.String,
        label: Schema.String,
      }),
      trackIds: Schema.Array(Schema.String),
    }),
  }),

  /** The Radio stops extending the queue; the queue itself is unchanged. */
  radioEnded: Events.synced({
    name: 'v1.RadioEnded',
    schema: Schema.Struct({
      queueId: Schema.String,
    }),
  }),

  queuePositionChanged: Events.synced({
    name: 'v1.QueuePositionChanged',
    schema: Schema.Struct({
      queueId: Schema.String,
      position: Schema.Number,
      trackId: Schema.optional(Schema.String),
    }),
  }),
}
