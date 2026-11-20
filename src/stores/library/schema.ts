/**
 * Library cache schema (CONTEXT.md: Library cache).
 *
 * The Provider media library lives here, outside LiveStore: it is a cache
 * that can be rebuilt from the Providers at any time, so it has no eventlog
 * and does not replicate across devices. JSON is stored as text and
 * booleans as 0/1; reads decode rows with the decoders in `rows.ts`, which
 * must match the columns below.
 *
 * Bumping LIBRARY_SCHEMA_VERSION drops and recreates every table (sync_state
 * included), which makes the next Provider sync start from scratch.
 */
export const LIBRARY_SCHEMA_VERSION = 1

export type LibraryTable = 'media' | 'artists' | 'albums' | 'media_genres' | 'sync_state'

export const LIBRARY_TABLES: readonly LibraryTable[] = ['media', 'artists', 'albums', 'media_genres', 'sync_state']

export const LIBRARY_DDL: readonly string[] = [
  `CREATE TABLE artists (
    id TEXT PRIMARY KEY, name TEXT NOT NULL,
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)`,
  `CREATE TABLE albums (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, artistId TEXT NOT NULL,
    thumbnailUrl TEXT, year INTEGER,
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)`,
  'CREATE INDEX idx_albums_artistId ON albums(artistId)',
  'CREATE INDEX idx_albums_name ON albums(name)',
  'CREATE INDEX idx_albums_year ON albums(year)',
  `CREATE TABLE media (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, artistId TEXT NOT NULL, albumId TEXT NOT NULL,
    type TEXT NOT NULL, duration INTEGER, track INTEGER, discNumber INTEGER,
    stream TEXT NOT NULL, cover TEXT, externalId TEXT, shareUrl TEXT, filePath TEXT,
    artistName TEXT NOT NULL DEFAULT '', albumName TEXT NOT NULL DEFAULT '',
    genresFlat TEXT NOT NULL DEFAULT '', providersFlat TEXT NOT NULL DEFAULT '',
    outside INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)`,
  'CREATE INDEX idx_media_artistId ON media(artistId)',
  'CREATE INDEX idx_media_albumId ON media(albumId)',
  'CREATE INDEX idx_media_type ON media(type)',
  'CREATE INDEX idx_media_createdAt ON media(createdAt)',
  'CREATE INDEX idx_media_genresFlat ON media(genresFlat)',
  'CREATE INDEX idx_media_providersFlat ON media(providersFlat)',
  'CREATE INDEX idx_media_artistName ON media(artistName)',
  'CREATE INDEX idx_media_title ON media(title)',
  'CREATE INDEX idx_media_artist_album ON media(artistId, albumId)',
  'CREATE INDEX idx_media_artist_type ON media(artistId, type)',
  'CREATE INDEX idx_media_outside ON media(outside)',
  'CREATE INDEX idx_media_outside_title_id ON media(outside, title, id)',
  `CREATE TABLE media_genres (
    id TEXT PRIMARY KEY, mediaId TEXT NOT NULL, genre TEXT NOT NULL, createdAt INTEGER NOT NULL)`,
  'CREATE INDEX idx_media_genres_genre ON media_genres(genre)',
  'CREATE INDEX idx_media_genres_mediaId ON media_genres(mediaId)',
  `CREATE TABLE sync_state (
    id TEXT PRIMARY KEY, lastSyncTimestamp TEXT NOT NULL DEFAULT '',
    lastKnownCount INTEGER NOT NULL DEFAULT 0, initialSyncCursor INTEGER NOT NULL DEFAULT 0,
    initialSyncComplete INTEGER NOT NULL DEFAULT 0, cursorPageSize INTEGER NOT NULL DEFAULT 0,
    updatedAt INTEGER NOT NULL)`,
]
