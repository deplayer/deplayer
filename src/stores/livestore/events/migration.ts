import { Events, Schema } from '@livestore/livestore'

const Rows = Schema.Array(Schema.Record({ key: Schema.String, value: Schema.Unknown }))

/**
 * One-time copy of a legacy (generation 1) store's user tables into this
 * store (stores/migration). Rows are the legacy tables' decoded rows.
 */
export const migrationEvents = {
  userDataImported: Events.synced({
    name: 'v1.UserDataImported',
    schema: Schema.Struct({
      settings: Rows,
      playlists: Rows,
      playlistItems: Rows,
      favorites: Rows,
      smartPlaylists: Rows,
      lyrics: Rows,
      playbackHistory: Rows,
      queue: Rows,
      queueItems: Rows,
    }),
  }),
}

export type UserDataSnapshot = Parameters<typeof migrationEvents.userDataImported>[0]
