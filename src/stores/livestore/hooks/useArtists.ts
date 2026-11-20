import { useMemo } from 'react'
import { useLibraryQuery } from '../../library/hooks'
import { artistRow, rowOf, text, type RowOf } from '../../library/rows'

export type ArtistRecord = RowOf<typeof artistRow>

/**
 * Artist Query Hooks — over the Library cache (CONTEXT.md). Empty until the
 * first result lands, then live on library writes.
 */

const ARTISTS = ['artists'] as const

const songArtistRow = rowOf('song artist', { id: text, artistId: text })

const byId = (rows: readonly ArtistRecord[]): Record<string, ArtistRecord> => Object.fromEntries(rows.map((a) => [a.id, a]))

/** All artists by name. */
export const useArtists = (): ArtistRecord[] =>
  useLibraryQuery(artistRow, 'SELECT * FROM artists ORDER BY name', [], ARTISTS).rows

/** All artists keyed by id. */
export const useArtistsMap = (): Record<string, ArtistRecord> => {
  const artists = useArtists()
  return useMemo(() => byId(artists), [artists])
}

/** Artists for specific ids, keyed by id. */
export const useArtistsByIds = (ids: string[]): Record<string, ArtistRecord> => {
  const { rows } = useLibraryQuery(
    artistRow,
    ids.length > 0 ? `SELECT * FROM artists WHERE id IN (${ids.map(() => '?').join(',')})` : null,
    ids,
    ARTISTS,
  )
  return useMemo(() => byId(rows), [rows])
}

/** One artist; null while loading or when absent. */
export const useArtistById = (id: string | null | undefined): ArtistRecord | null =>
  useLibraryQuery(artistRow, id ? 'SELECT * FROM artists WHERE id = ? LIMIT 1' : null, id ? [id] : [], ARTISTS).rows[0] ?? null

/** artistId → library track ids (by title), for the artists table counts. */
export const useSongsByArtist = (): Record<string, string[]> => {
  const { rows } = useLibraryQuery(songArtistRow, 'SELECT id, artistId FROM media WHERE outside = 0 ORDER BY title', [], ['media'])
  return useMemo(() => {
    const map: Record<string, string[]> = {}
    for (const song of rows) if (song.artistId) (map[song.artistId] ??= []).push(song.id)
    return map
  }, [rows])
}
