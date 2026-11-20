import { useMemo } from 'react'
import { useLibraryQuery, useMediaRows } from '../../library/hooks'
import type { MediaRow } from '../../../types/media'
import { usePlayCounts, withPlayCounts } from './usePlayCounts'

type AlbumRecord = { id: string; name: string; artistId: string; artistName?: string; thumbnailUrl?: string; year?: number; createdAt: number; updatedAt: number; [key: string]: unknown }

/**
 * Album Query Hooks — over the Library cache (CONTEXT.md). Empty until the
 * first result lands, then live on library writes.
 */

const ALBUMS = ['albums'] as const

/** All albums, newest first. */
export const useAlbums = (): AlbumRecord[] =>
  useLibraryQuery<AlbumRecord>('SELECT * FROM albums ORDER BY createdAt DESC', [], ALBUMS).rows

/** All albums keyed by id. */
export const useAlbumsMap = (): Record<string, AlbumRecord> => {
  const albums = useAlbums()
  return useMemo(() => Object.fromEntries(albums.map((a) => [a.id, a])), [albums])
}

/** One album; null while loading or when absent. */
export const useAlbumById = (id: string | null | undefined): AlbumRecord | null =>
  useLibraryQuery<AlbumRecord>(id ? 'SELECT * FROM albums WHERE id = ? LIMIT 1' : null, id ? [id] : [], ALBUMS).rows[0] ?? null

/** An artist's albums, newest year first. */
export const useAlbumsByArtist = (artistId: string | null | undefined): AlbumRecord[] =>
  useLibraryQuery<AlbumRecord>(
    artistId ? 'SELECT * FROM albums WHERE artistId = ? ORDER BY year DESC' : null,
    artistId ? [artistId] : [],
    ALBUMS,
  ).rows

/** artistId → album ids (newest year first). */
export const useAlbumIdsByArtist = (): Record<string, string[]> => {
  const { rows } = useLibraryQuery<{ id: string; artistId: string }>('SELECT id, artistId FROM albums ORDER BY year DESC', [], ALBUMS)
  return useMemo(() => {
    const map: Record<string, string[]> = {}
    for (const album of rows) if (album.artistId) (map[album.artistId] ??= []).push(album.id)
    return map
  }, [rows])
}

/**
 * Songs grouped by album for one artist: only that artist's library tracks
 * are read. Play counts come from playback_history.
 */
export const useSongsByAlbumForArtist = (artistId: string | null | undefined) => {
  const rows = useMediaRows(
    artistId ? 'SELECT * FROM media WHERE artistId = ? AND outside = 0 ORDER BY track' : null,
    artistId ? [artistId] : [],
  )
  const counts = usePlayCounts()
  return useMemo(() => {
    const songsByAlbum: Record<string, string[]> = {}
    const mediaMap: Record<string, MediaRow> = {}
    const allSongIds: string[] = []
    for (const row of withPlayCounts(rows, counts)) {
      mediaMap[row.id] = row
      allSongIds.push(row.id)
      if (row.albumId) (songsByAlbum[row.albumId] ??= []).push(row.id)
    }
    return { songsByAlbum, mediaMap, allSongIds }
  }, [rows, counts])
}

/** Recently added albums, newest first. */
export const useRecentAlbums = (limit = 10): AlbumRecord[] =>
  useLibraryQuery<AlbumRecord>('SELECT * FROM albums ORDER BY createdAt DESC LIMIT ?', [limit], ALBUMS).rows
