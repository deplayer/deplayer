import { useMemo } from 'react'
import { getLocalRecommendations } from '../../../services/Recommendations/RecommendationService'
import { useLibraryQuery } from '../../library/hooks'
import { usePlayCounts } from './usePlayCounts'

type Candidate = { id: string; title: string; artistId: string; artistName: string; genresFlat: string; cover: unknown }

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
  const { rows } = useLibraryQuery<Candidate>(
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
      ...item,
      playCount: counts.get(item.id) ?? 0,
      genres: item.genresFlat ? item.genresFlat.split(',').map((g) => g.trim()) : [],
    }))
    return getLocalRecommendations({ sourceArtistId: artistId, sourceGenres: genres, library, limit })
  }, [artistId, genres, rows, counts, limit])
}
