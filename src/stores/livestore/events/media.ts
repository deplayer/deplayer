import { Events, Schema } from '@livestore/livestore'

/**
 * Media user-data events. Media rows themselves live in the Library cache
 * (CONTEXT.md), outside LiveStore; these events record what the user did
 * with them.
 */
export const mediaEvents = {
  /** A track was played: one playback_history row (the source of play counts). */
  mediaPlayed: Events.synced({
    name: 'v1.MediaPlayed',
    schema: Schema.Struct({
      id: Schema.String,
    }),
  }),

  /**
   * An Outside track's library copy arrived: queue places, Radio marks and
   * the heart move to the library track. The Outside row is removed from
   * the Library cache separately.
   */
  outsideTrackSupersededUser: Events.synced({
    name: 'v1.OutsideTrackSupersededUser',
    schema: Schema.Struct({
      outsideId: Schema.String,
      libraryId: Schema.String,
    }),
  }),
}
