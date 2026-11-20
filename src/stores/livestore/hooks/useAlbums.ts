import { useMemo } from 'react'
import { useLibraryQuery, useMediaRows } from '../../library/hooks'
import { albumRow, rowOf, text, type RowOf } from '../../library/rows'
import type { MediaRow } from '../../../types/media'
import { usePlayCounts, withPlayCounts } from './usePlayCounts'

export type AlbumRecord = RowOf<typeof albumRow>

/**
 * Album Query Hooks — over the Library cache (CONTEXT.md). Empty until the
 * first result lands, then live on library writes.
 */

const ALBUMS = ['albums', 'artists'] as const

/** Album columns plus the artist's name (NULL when the artist row is missing). */
const ALBUM_SELECT = 'SELECT al.*, ar.name AS artistName FROM albums al LEFT JOIN artists ar ON ar.id = al.artistId'

const albumArtistRow = rowOf('album artist', { id: text, artistId: text })

/** All albums, newest first. */
export const useAlbums = (): AlbumRecord[] =>
  useLibraryQuery(albumRow, `${ALBUM_SELECT} ORDER BY al.createdAt DESC`, [], ALBUMS).rows

/** All albums keyed by id. */
export const useAlbumsMap = (): Record<string, AlbumRecord> => {
  const albums = useAlbums()
  return useMemo(() => Object.fromEntries(albums.map((a) => [a.id, a])), [albums])
}

/** One album; null while loading or when absent. */
export const useAlbumById = (id: string | null | undefined): AlbumRecord | null =>
  useLibraryQuery(albumRow, id ? `${ALBUM_SELECT} WHERE al.id = ? LIMIT 1` : null, id ? [id] : [], ALBUMS).rows[0] ?? null

/** An artist's albums, newest year first. */
export const useAlbumsByArtist = (artistId: string | null | undefined): AlbumRecord[] =>
  useLibraryQuery(
    albumRow,
    artistId ? `${ALBUM_SELECT} WHERE al.artistId = ? ORDER BY al.year DESC` : null,
    artistId ? [artistId] : [],
    ALBUMS,
  ).rows

/** artistId → album ids (newest year first). */
export const useAlbumIdsByArtist = (): Record<string, string[]> => {
  const { rows } = useLibraryQuery(albumArtistRow, 'SELECT id, artistId FROM albums ORDER BY year DESC', [], ['albums'])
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
  useLibraryQuery(albumRow, `${ALBUM_SELECT} ORDER BY al.createdAt DESC LIMIT ?`, [limit], ALBUMS).rows
