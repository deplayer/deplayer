type MediaItem = {
  id: string
  artistId: string
  genres: readonly string[]
  playCount: number
}

type RecommendationParams<T extends MediaItem> = {
  sourceArtistId: string
  sourceGenres: string[]
  library: T[]
  limit?: number
  maxPerArtist?: number
}

/**
 * Get recommendations based on local genre analysis.
 * Finds songs sharing genres with source, excluding the source artist.
 * Ranks by genre overlap count, then playCount.
 * Limits per artist to ensure variety.
 */
export const getLocalRecommendations = <T extends MediaItem>({
  sourceArtistId,
  sourceGenres,
  library,
  limit = 15,
  maxPerArtist = 2,
}: RecommendationParams<T>): T[] => {
  if (!sourceGenres.length) return []

  const sourceGenreSet = new Set(sourceGenres)

  const scored = library.flatMap((item) => {
    if (item.artistId === sourceArtistId) return []
    const overlap = item.genres.filter((g) => sourceGenreSet.has(g)).length
    return overlap > 0 ? [{ item, overlap }] : []
  })
  .sort((a, b) => {
      if (b.overlap !== a.overlap) return b.overlap - a.overlap
      return b.item.playCount - a.item.playCount
    })

  const artistCount: Record<string, number> = {}
  const results: T[] = []

  for (const { item } of scored) {
    const count = artistCount[item.artistId] || 0
    if (count >= maxPerArtist) continue
    artistCount[item.artistId] = count + 1
    results.push(item)
    if (results.length >= limit) break
  }

  return results
}
