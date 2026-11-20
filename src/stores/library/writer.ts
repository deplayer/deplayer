import type { ScanStatus } from '../../providers/IMusicProvider'
import { normalizeGenres } from '../../utils/genres'
import type { NormalizedMedia } from '../../utils/normalizeMedia'
import type { LibraryClient, LibraryStatement, SqlValue } from './client'
import { partitionSyncBatch, type ExistingMediaRow } from './mediaDiff'
import { bool, nullable, num, queryRows, rowOf, text } from './rows'
import type { LibraryTable } from './schema'

/** Resume position saved in the same transaction as the page it follows. */
export interface SyncCursor {
  providerKey: string
  scanStatus: ScanStatus
  /** nextCursor from the page; null when the stream completed. */
  cursor: number | null
  complete: boolean
  pageSize: number
}

const EXISTENCE_CHUNK = 500
const MEDIA_TABLES: readonly LibraryTable[] = ['media', 'artists', 'albums', 'media_genres']

/** Column values for one media row, in MEDIA_COLUMNS order. */
const MEDIA_COLUMNS = [
  'title', 'artistId', 'albumId', 'type', 'duration', 'track', 'discNumber', 'stream', 'cover',
  'externalId', 'shareUrl', 'filePath', 'artistName', 'albumName', 'genresFlat', 'providersFlat',
] as const

/** The row a NormalizedMedia item stores (JSON as text), minus id/outside/timestamps. */
export const toLibraryRow = (item: NormalizedMedia): readonly SqlValue[] => {
  const { media, artist, album } = item
  return [
    media.title,
    artist.id,
    album.id,
    media.type,
    media.duration || null,
    media.track ?? null,
    media.discNumber ?? null,
    JSON.stringify(media.stream ?? {}),
    media.cover ? JSON.stringify(media.cover) : null,
    media.externalId ?? null,
    media.shareUrl ?? null,
    media.filePath ?? null,
    artist.name,
    album.name,
    normalizeGenres(media.genres).join(','),
    Object.keys(media.stream ?? {}).join(','),
  ]
}

const derivedRows = (item: NormalizedMedia, now: number): LibraryStatement[] => [
  { sql: 'INSERT OR IGNORE INTO artists (id, name, createdAt, updatedAt) VALUES (?, ?, ?, ?)', binds: [item.artist.id, item.artist.name, now, now] },
  {
    sql: 'INSERT OR IGNORE INTO albums (id, name, artistId, thumbnailUrl, year, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
    binds: [item.album.id, item.album.name, item.album.artistId, item.album.thumbnailUrl ?? null, item.album.year ?? null, now, now],
  },
]

const genreRows = (item: NormalizedMedia, now: number): LibraryStatement[] =>
  normalizeGenres(item.media.genres).map((genre) => ({
    sql: 'INSERT OR IGNORE INTO media_genres (id, mediaId, genre, createdAt) VALUES (?, ?, ?, ?)',
    binds: [JSON.stringify([item.media.id, genre]), item.media.id, genre, now],
  }))

const insertMedia = (item: NormalizedMedia, outside: boolean, now: number): LibraryStatement => ({
  sql: `INSERT OR IGNORE INTO media (id, ${MEDIA_COLUMNS.join(', ')}, outside, createdAt, updatedAt)
        VALUES (?, ${MEDIA_COLUMNS.map(() => '?').join(', ')}, ?, ?, ?)`,
  binds: [item.media.id, ...toLibraryRow(item), outside ? 1 : 0, now, now],
})

const updateMedia = (item: NormalizedMedia, where: string, now: number, extra = ''): LibraryStatement => ({
  sql: `UPDATE media SET ${MEDIA_COLUMNS.map((c) => `${c} = ?`).join(', ')}${extra}, updatedAt = ? WHERE ${where}`,
  binds: [...toLibraryRow(item), now, item.media.id],
})

const syncStateRow = (c: SyncCursor, now: number): LibraryStatement => ({
  sql: `INSERT INTO sync_state (id, lastSyncTimestamp, lastKnownCount, initialSyncCursor, initialSyncComplete, cursorPageSize, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET lastSyncTimestamp = excluded.lastSyncTimestamp, lastKnownCount = excluded.lastKnownCount,
          initialSyncCursor = excluded.initialSyncCursor, initialSyncComplete = excluded.initialSyncComplete,
          cursorPageSize = excluded.cursorPageSize, updatedAt = excluded.updatedAt`,
  binds: [c.providerKey, c.scanStatus.lastScan, c.scanStatus.count, c.cursor ?? 0, c.complete ? 1 : 0, c.pageSize, now],
})

const existingMediaRow = rowOf('existing media', {
  id: text,
  type: nullable(text),
  duration: nullable(num),
  discNumber: nullable(num),
  genresFlat: nullable(text),
  providersFlat: nullable(text),
  externalId: nullable(text),
  shareUrl: nullable(text),
  filePath: nullable(text),
  outside: bool,
})

const readExisting = async (lib: LibraryClient, items: readonly NormalizedMedia[]) => {
  const existing = new Map<string, ExistingMediaRow>()
  for (let off = 0; off < items.length; off += EXISTENCE_CHUNK) {
    const slice = items.slice(off, off + EXISTENCE_CHUNK).map((i) => i.media.id)
    const rows = await queryRows(
      lib,
      existingMediaRow,
      `SELECT id, type, duration, discNumber, genresFlat, providersFlat, externalId, shareUrl, filePath, outside
       FROM media WHERE id IN (${slice.map(() => '?').join(',')})`,
      slice,
    )
    for (const row of rows) existing.set(row.id, row)
  }
  return existing
}

/**
 * Store one page of Provider media, plus its resume cursor when given, in a
 * single transaction: the cursor can never run ahead of its rows.
 *
 * Library items add or update rows and derive artist/album/genre rows; an
 * item over an Outside row turns it into a library row. Outside items never
 * overwrite a library row and derive nothing (CONTEXT.md, Outside track).
 */
export async function applySyncPage(
  lib: LibraryClient,
  items: readonly NormalizedMedia[],
  cursor?: SyncCursor,
): Promise<{ added: number; updated: number }> {
  const { newItems, changedItems } = partitionSyncBatch(items, await readExisting(lib, items))
  const now = Date.now()
  const statements: LibraryStatement[] = []
  for (const item of newItems) {
    if (item.media.outside) {
      statements.push(insertMedia(item, true, now))
    } else {
      statements.push(...derivedRows(item, now), insertMedia(item, false, now), ...genreRows(item, now))
    }
  }
  for (const item of changedItems) {
    if (item.media.outside) {
      statements.push(updateMedia(item, 'id = ? AND outside = 1', now))
    } else {
      statements.push(
        ...derivedRows(item, now),
        updateMedia(item, 'id = ?', now, ', outside = 0'),
        { sql: 'DELETE FROM media_genres WHERE mediaId = ?', binds: [item.media.id] },
        ...genreRows(item, now),
      )
    }
  }
  const tables: LibraryTable[] = statements.length > 0 ? [...MEDIA_TABLES] : []
  if (cursor) {
    statements.push(syncStateRow(cursor, now))
    tables.push('sync_state')
  }
  if (statements.length > 0) await lib.write(statements, tables)
  return { added: newItems.length, updated: changedItems.length }
}

export async function removeMedia(lib: LibraryClient, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const placeholders = ids.map(() => '?').join(',')
  await lib.write(
    [
      { sql: `DELETE FROM media_genres WHERE mediaId IN (${placeholders})`, binds: ids },
      { sql: `DELETE FROM media WHERE id IN (${placeholders})`, binds: ids },
    ],
    ['media', 'media_genres'],
  )
}

/** Empties the library, sync_state included, so the next sync starts over. */
export const clearLibrary = (lib: LibraryClient): Promise<void> => lib.reset()

/** Drops an Outside row once its library copy exists (queue/heart moves live in LiveStore). */
export async function supersedeOutside(lib: LibraryClient, outsideId: string): Promise<void> {
  await lib.write(
    [
      { sql: 'DELETE FROM media_genres WHERE mediaId = ? AND mediaId IN (SELECT id FROM media WHERE outside = 1)', binds: [outsideId] },
      { sql: 'DELETE FROM media WHERE id = ? AND outside = 1', binds: [outsideId] },
    ],
    ['media', 'media_genres'],
  )
}
