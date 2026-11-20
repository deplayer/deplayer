import { useMemo } from 'react'
import { useLibraryQuery, useMediaRows } from '../../library/hooks'
import type { MediaRow } from '../../../types/media'
import { usePlayCounts, withPlayCounts } from './usePlayCounts'

const GENRES = ['media_genres'] as const

/** genre → song ids (Library cache). */
export const useSongsByGenre = (): Record<string, string[]> => {
  const { rows } = useLibraryQuery<{ mediaId: string; genre: string }>(
    'SELECT mediaId, genre FROM media_genres ORDER BY genre',
    [],
    GENRES,
  )
  return useMemo(() => {
    const songsByGenre: Record<string, string[]> = {}
    for (const row of rows) {
      const genre = typeof row.genre === 'string' ? row.genre.trim() : ''
      if (!row.mediaId || !genre) continue
      ;(songsByGenre[genre] ??= []).push(row.mediaId)
    }
    return songsByGenre
  }, [rows])
}

/** Every genre with its song count, most songs first. */
export const useGenres = (): Array<{ name: string; count: number }> => {
  const { rows } = useLibraryQuery<{ name: string; count: number }>(
    'SELECT genre AS name, COUNT(*) AS count FROM media_genres GROUP BY genre ORDER BY count DESC, name ASC',
    [],
    GENRES,
  )
  return useMemo(
    () =>
      rows.flatMap((row) => {
        const name = typeof row.name === 'string' ? row.name.trim() : ''
        const count = Number(row.count)
        return name && Number.isFinite(count) && count > 0 ? [{ name, count }] : []
      }),
    [rows],
  )
}

/**
 * Library tracks in a genre, matched EXACTLY through the indexed
 * `media_genres` join — the collection filter's semantics, not a substring
 * match on genresFlat ("Rock" must not pull in "Punk Rock").
 */
export const useMediaByGenre = (genre: string | undefined | null, limit = 25): MediaRow[] => {
  const rows = useMediaRows(
    genre
      ? `SELECT m.* FROM media m INNER JOIN media_genres mg ON mg.mediaId = m.id
         WHERE mg.genre = ? AND m.outside = 0 ORDER BY m.id LIMIT ?`
      : null,
    genre ? [genre, limit] : [],
  )
  const counts = usePlayCounts()
  return useMemo(() => withPlayCounts(rows, counts), [rows, counts])
}
