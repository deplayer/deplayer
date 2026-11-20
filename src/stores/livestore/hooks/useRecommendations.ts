import { useMemo } from 'react'
import { getLocalRecommendations } from '../../../services/Recommendations/RecommendationService'
import { useLibraryQuery } from '../../library/hooks'
import { nullable, rowOf, text } from '../../library/rows'
import { parseCover } from '../transformMedia'
import { parseGenresCsv } from '../../../utils/genres'
import { usePlayCounts } from './usePlayCounts'

const candidateRow = rowOf('recommendation candidate', {
  id: text,
  title: text,
  artistId: text,
  artistName: text,
  genresFlat: text,
  cover: nullable(text),
})

/** Candidate pool size: the most played tracks of other artists. */
const POOL = 200

/**
 * "Because you listened to X": local genre similarity over library tracks
 * by other artists, weighted by play counts from playback_history.
 *
 * @param artistId - Source artist ID
 * @param _artistName - Source artist name (reserved for future Last.fm lookup)
 * @param genres - Source genres to match against
 * @param limit - Max results (default 15)
 */
export const useRecommendations = (
  artistId: string | undefined,
  _artistName: string | undefined,
  genres: string[],
  limit = 15,
) => {
  const counts = usePlayCounts()
  // Rank candidates by plays before the library query so the pool is the
  // most played tracks; unplayed ones fill the rest in id order.
  const playedIds = useMemo(
    () => [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, POOL).map(([id]) => id),
    [counts],
  )
  const { rows } = useLibraryQuery(
    candidateRow,
    artistId
      ? `SELECT id, title, artistId, artistName, genresFlat, cover FROM media
         WHERE artistId <> ? AND outside = 0
         ORDER BY ${playedIds.length > 0 ? `id IN (${playedIds.map(() => '?').join(',')}) DESC, ` : ''}id
         LIMIT ?`
      : null,
    artistId ? [artistId, ...playedIds, POOL] : [],
    ['media'],
  )

  return useMemo(() => {
    if (!artistId || !genres.length) return []
    const library = rows.map((item) => ({
      id: item.id,
      title: item.title,
      artistId: item.artistId,
      artistName: item.artistName,
      cover: parseCover(item.cover),
      playCount: counts.get(item.id) ?? 0,
      genres: parseGenresCsv(item.genresFlat),
    }))
    return getLocalRecommendations({ sourceArtistId: artistId, sourceGenres: genres, library, limit })
  }, [artistId, genres, rows, counts, limit])
}
