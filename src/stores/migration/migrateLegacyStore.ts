import { Schema, type Store } from '@livestore/livestore'
import type { LibraryClient, LibraryStatement, LibraryTable } from '../library/client'
import { tables as legacyTables, type schema as legacySchemaType } from '../livestore/legacy/schemaV9'
import { events, type schema as appSchema } from '../livestore/schema'
import type { UserDataSnapshot } from '../livestore/events/migration'
import { createLogger } from '../../utils/logger'

const logger = createLogger({ namespace: 'migrateLegacyStore' })

/**
 * One-time copy of a generation-1 store (media in the eventlog) into the
 * Library cache (media) and a generation-2 store (user data), after which the
 * generation-1 store's files are deleted. The UserDataImported event is a
 * single atomic commit, so a run interrupted at any point redoes the whole
 * copy on the next boot and still yields one copy.
 */

export type LegacyStore = Store<typeof legacySchemaType>
type G2Store = Pick<Store<typeof appSchema>, 'query' | 'commit'>

export type MigrationResult = 'migrated' | 'nothing-to-migrate'

export interface MigrationDeps {
  library: LibraryClient
  /** The generation-1 store, or null when this device has none. */
  openLegacy(): Promise<LegacyStore | null>
  /**
   * The generation-2 store. Importing is idempotent across devices: the
   * snapshot rows keep their ids, and inserts ignore existing ids.
   */
  openG2(): Promise<G2Store>
  /** Wait until the g2 store persisted its commits, then release it. */
  closeG2?(g2: G2Store): Promise<void>
  /** Shut the legacy store down and delete its files. */
  discardLegacy(legacy: LegacyStore): Promise<void>
}

const CHUNK = 500

/** Library columns are text, integer or NULL. */
const LibraryRows = Schema.Array(Schema.Record({ key: Schema.String, value: Schema.Union(Schema.String, Schema.Number, Schema.Null) }))

/** Library columns per table (media drops the never-written playCount). */
const LIBRARY_COPY: ReadonlyArray<{ table: LibraryTable; columns: readonly string[] }> = [
  { table: 'artists', columns: ['id', 'name', 'createdAt', 'updatedAt'] },
  { table: 'albums', columns: ['id', 'name', 'artistId', 'thumbnailUrl', 'year', 'createdAt', 'updatedAt'] },
  {
    table: 'media',
    columns: ['id', 'title', 'artistId', 'albumId', 'type', 'duration', 'track', 'discNumber', 'stream', 'cover', 'externalId',
      'shareUrl', 'filePath', 'artistName', 'albumName', 'genresFlat', 'providersFlat', 'outside', 'createdAt', 'updatedAt'],
  },
  { table: 'media_genres', columns: ['id', 'mediaId', 'genre', 'createdAt'] },
  {
    table: 'sync_state',
    columns: ['id', 'lastSyncTimestamp', 'lastKnownCount', 'initialSyncCursor', 'initialSyncComplete', 'cursorPageSize', 'updatedAt'],
  },
]

const cell = (value: unknown): string | number | null => {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' || typeof value === 'number') return value
  return JSON.stringify(value)
}

/** Copy the legacy media tables into the (emptied) Library cache. */
async function copyLibrary(legacy: LegacyStore, library: LibraryClient): Promise<number> {
  await library.reset()
  let mediaRows = 0
  for (const { table, columns } of LIBRARY_COPY) {
    const rows = legacy.query({ query: `SELECT ${columns.join(', ')} FROM ${table}`, bindValues: [], schema: LibraryRows })
    if (table === 'media') mediaRows = rows.length
    for (let off = 0; off < rows.length; off += CHUNK) {
      const chunk = rows.slice(off, off + CHUNK)
      const statement: LibraryStatement = {
        sql: `INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES ${chunk.map(() => `(${columns.map(() => '?').join(',')})`).join(',')}`,
        binds: chunk.flatMap((row) => columns.map((c) => cell(row[c]))),
      }
      await library.write([statement], [table])
    }
  }
  return mediaRows
}

/** The legacy store's user tables, as decoded rows. */
function readUserData(legacy: LegacyStore): UserDataSnapshot {
  return {
    settings: legacy.query(legacyTables.settings.select()),
    playlists: legacy.query(legacyTables.playlists.select()),
    playlistItems: legacy.query(legacyTables.playlistItems.select()),
    favorites: legacy.query(legacyTables.favorites.select()),
    smartPlaylists: legacy.query(legacyTables.smartPlaylists.select()),
    lyrics: legacy.query(legacyTables.lyrics.select()),
    playbackHistory: legacy.query(legacyTables.playbackHistory.select()),
    queue: legacy.query(legacyTables.queue.select()),
    queueItems: legacy.query(legacyTables.queueItems.select()),
  }
}

export async function migrateLegacyStore(deps: MigrationDeps): Promise<MigrationResult> {
  const legacy = await deps.openLegacy()
  if (!legacy) return 'nothing-to-migrate'

  const mediaRows = await copyLibrary(legacy, deps.library)
  const g2 = await deps.openG2()
  // Idempotent: rows keep their ids and inserts ignore existing ones, so a
  // rerun, or a second device importing the same synced history, adds no
  // copies. Settings are the exception — the legacy row wins (see the
  // materializer), so defaults written by an earlier failed boot cannot
  // hide the user's Providers.
  g2.commit(events.userDataImported(readUserData(legacy)))
  logger.info(`Migrated ${mediaRows} media rows and the user data`)
  await deps.closeG2?.(g2)
  await deps.discardLegacy(legacy)
  return 'migrated'
}
