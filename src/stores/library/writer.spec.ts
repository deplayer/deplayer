import { describe, it, expect, vi } from 'vitest'
import { makeTestLibrary } from '../../test-utils/library'
import { normalizeMedia, type RawMediaInput } from '../../utils/normalizeMedia'
import { applySyncPage, clearLibrary, removeMedia, supersedeOutside, type SyncCursor } from './writer'
import type { LibraryClient } from './client'
import { idRow, num, queryRows, rowOf, text } from './rows'

const flagStreamRow = rowOf('flagStream', { outside: num, stream: text })

const song = (title: string, over: RawMediaInput = {}) =>
  normalizeMedia({
    title,
    artistName: 'Artist',
    albumName: 'Album',
    genres: ['Rock'],
    stream: { subsonic: { service: 'subsonic', uris: [{ uri: `http://x/${title}` }] } },
    ...over,
  })

const cursor = (over: Partial<SyncCursor> = {}): SyncCursor => ({
  providerKey: 'subsonic',
  scanStatus: { scanning: false, count: 10, lastScan: '2026-11-20T00:00:00Z' },
  cursor: 500,
  complete: false,
  pageSize: 500,
  ...over,
})

const ids = async (lib: LibraryClient, sql: string, binds: (string | number)[] = []) =>
  (await queryRows(lib, idRow, sql, binds)).map((r) => r.id)

describe('applySyncPage', () => {
  it('stores media with derived artists, albums and genres', async () => {
    const lib = await makeTestLibrary()
    const a = song('A', { genres: ['Rock', 'Jazz'] })
    expect(await applySyncPage(lib, [a])).toEqual({ added: 1, updated: 0 })
    expect(await ids(lib, 'SELECT id FROM media')).toEqual([a.media.id])
    expect(await ids(lib, 'SELECT id FROM artists')).toEqual([a.artist.id])
    expect(await ids(lib, 'SELECT id FROM albums')).toEqual([a.album.id])
    expect((await queryRows(lib, rowOf('genre', { genre: text }), 'SELECT genre FROM media_genres ORDER BY genre')).map((r) => r.genre)).toEqual(['Jazz', 'Rock'])
    const [row] = await queryRows(lib, rowOf('media', { genresFlat: text, providersFlat: text, outside: num, stream: text }), 'SELECT * FROM media')
    expect(row).toMatchObject({ genresFlat: 'Rock,Jazz', providersFlat: 'subsonic', outside: 0 })
    expect(JSON.parse(row?.stream ?? 'null')).toEqual(a.media.stream)
  })

  it('page and cursor commit together', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A')], cursor({ cursor: 500 }))
    // A failure at the end of the transaction (after the cursor upsert) must
    // take the page's rows down with it.
    const failing: LibraryClient = {
      ...lib,
      write: (statements, tables) => lib.write([...statements, { sql: 'INSERT INTO no_such_table VALUES (1)' }], tables),
    }
    await expect(applySyncPage(failing, [song('C')], cursor({ cursor: 1000 }))).rejects.toThrow()
    expect(await lib.query('SELECT initialSyncCursor FROM sync_state')).toEqual([{ initialSyncCursor: 500 }])
    expect(await lib.query('SELECT count(*) AS n FROM media')).toEqual([{ n: 1 }])
  })

  it('writes the resume cursor fields', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [], cursor({ cursor: null, complete: true }))
    expect(await lib.query('SELECT id, lastSyncTimestamp, lastKnownCount, initialSyncCursor, initialSyncComplete, cursorPageSize FROM sync_state')).toEqual([
      { id: 'subsonic', lastSyncTimestamp: '2026-11-20T00:00:00Z', lastKnownCount: 10, initialSyncCursor: 0, initialSyncComplete: 1, cursorPageSize: 500 },
    ])
  })

  it('library item over an outside row clears the flag and replaces stream', async () => {
    const lib = await makeTestLibrary()
    const outside = song('A', { outside: true, stream: { subsonic: { service: 'subsonic', uris: [{ uri: 'http://old' }] } } })
    await applySyncPage(lib, [outside])
    expect(await ids(lib, 'SELECT id FROM artists')).toEqual([])
    expect(await applySyncPage(lib, [song('A')])).toEqual({ added: 0, updated: 1 })
    const [row] = await queryRows(lib, flagStreamRow, 'SELECT outside, stream FROM media')
    if (!row) throw new Error('missing media row')
    expect(row.outside).toBe(0)
    expect(JSON.parse(row.stream).subsonic.uris[0].uri).toBe('http://x/A')
    expect(await ids(lib, 'SELECT id FROM artists')).toHaveLength(1)
  })

  it('outside item never overwrites a library row', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A')])
    await applySyncPage(lib, [song('A', { outside: true, stream: { subsonic: { service: 'subsonic', uris: [{ uri: 'http://other' }] } } })])
    const [row] = await queryRows(lib, flagStreamRow, 'SELECT outside, stream FROM media')
    if (!row) throw new Error('missing media row')
    expect(row.outside).toBe(0)
    expect(JSON.parse(row.stream).subsonic.uris[0].uri).toBe('http://x/A')
  })

  it('outside rows derive no artists, albums or genres', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A', { outside: true })])
    expect(await lib.query('SELECT count(*) AS n FROM artists')).toEqual([{ n: 0 }])
    expect(await lib.query('SELECT count(*) AS n FROM albums')).toEqual([{ n: 0 }])
    expect(await lib.query('SELECT count(*) AS n FROM media_genres')).toEqual([{ n: 0 }])
    expect(await lib.query('SELECT outside FROM media')).toEqual([{ outside: 1 }])
  })

  it('changed genres replace media_genres rows', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A', { genres: ['Rock'] })])
    await applySyncPage(lib, [song('A', { genres: ['Pop'] })])
    expect(await lib.query('SELECT genre FROM media_genres')).toEqual([{ genre: 'Pop' }])
    expect(await lib.query('SELECT genresFlat FROM media')).toEqual([{ genresFlat: 'Pop' }])
  })

  it('unchanged items write nothing', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A')])
    const listener = vi.fn()
    lib.subscribe(['media', 'artists', 'albums', 'media_genres'], listener)
    expect(await applySyncPage(lib, [song('A')])).toEqual({ added: 0, updated: 0 })
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('removal', () => {
  it('removeMedia deletes rows and their genres', async () => {
    const lib = await makeTestLibrary()
    const a = song('A')
    const b = song('B')
    await applySyncPage(lib, [a, b])
    await removeMedia(lib, [a.media.id])
    expect(await ids(lib, 'SELECT id FROM media')).toEqual([b.media.id])
    expect(await lib.query('SELECT mediaId FROM media_genres')).toEqual([{ mediaId: b.media.id }])
  })

  it('clearLibrary empties media and sync_state', async () => {
    const lib = await makeTestLibrary()
    await applySyncPage(lib, [song('A')], cursor())
    await clearLibrary(lib)
    for (const t of ['media', 'artists', 'albums', 'media_genres', 'sync_state']) {
      expect(await lib.query(`SELECT count(*) AS n FROM ${t}`)).toEqual([{ n: 0 }])
    }
  })

  it('supersedeOutside deletes only the outside row', async () => {
    const lib = await makeTestLibrary()
    const outside = song('Away', { outside: true, forcedId: 'abcdefghijklmnopqrstuv' })
    const library = song('Kept')
    await applySyncPage(lib, [outside, library])
    await supersedeOutside(lib, outside.media.id)
    expect(await ids(lib, 'SELECT id FROM media')).toEqual([library.media.id])
    await supersedeOutside(lib, library.media.id)
    expect(await ids(lib, 'SELECT id FROM media')).toEqual([library.media.id])
  })
})
