import type { MediaRow } from '../types/media';

export const sortByPlayCount = (
  songId1: string,
  songId2: string,
  rows: { [key: string]: MediaRow }
) => {
  const song1 = rows[songId1];
  const song2 = rows[songId2];

  if (!song1 || !song2) return 0;
  
  const playCount1 = song1.playCount || 0;
  const playCount2 = song2.playCount || 0;

  if (playCount1 < playCount2) return 1;
  if (playCount1 > playCount2) return -1;

  // Deterministic order on ties so recommendation lists are stable
  // across renders.
  return songId1 < songId2 ? -1 : songId1 > songId2 ? 1 : 0;
};

/**
 * The top-N songs by play count among a set of song ids.
 *
 * Deep interface: callers hand over the ids, the collection row map and a
 * limit, and get back the ordered `MediaRow[]`. The copy-before-sort (the
 * incoming id array is shared collection state), sort, slice and row
 * lookup are implementation details concentrated here instead of being
 * re-assembled at each call site.
 */
export const topSongsByPlayCount = (
  songIds: string[],
  rows: { [key: string]: MediaRow },
  limit: number
): MediaRow[] =>
  [...songIds]
    .sort((a, b) => sortByPlayCount(a, b, rows))
    .slice(0, Math.max(0, limit))
    .map((songId) => rows[songId])
    .filter((song): song is MediaRow => Boolean(song));
 