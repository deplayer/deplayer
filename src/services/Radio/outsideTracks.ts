/**
 * Outside track housekeeping (CONTEXT.md, Outside track): replace an
 * Outside track with its library copy once the Provider acquired it, and
 * drop Outside tracks nothing refers to any more.
 */

import type { LiveStore } from '../../stores/livestore/accessor'
import { mediaEvents } from '../../stores/livestore/events/media'

/** Title key for matching copies: no case, punctuation or featured artists. */
export function normalizeTrackTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[([](?:feat|ft|featuring)\.?\s[^)\]]*[)\]]/g, ' ')
    .replace(/\s(?:feat|ft|featuring)\.?\s.*$/, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

const normalizeArtist = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

type Row = { id: string; title: string; artistName: string; providersFlat: string }

const providerSet = (flat: string) => new Set(flat.split(',').filter(Boolean))

/**
 * Supersede every Outside track that has exactly one library copy from the
 * same Provider (same artist and title once normalized). Ambiguous matches
 * are left alone. Returns how many were superseded.
 */
export function supersedeOutsideTracks(store: LiveStore): number {
  // The playing track is left for the next track change: superseding it
  // would delete the row the player and views are showing.
  const outside = store.query({
    query: `SELECT id, title, artistName, providersFlat FROM media WHERE outside = 1
      AND id NOT IN (SELECT currentTrackId FROM queue WHERE currentTrackId IS NOT NULL)`,
    bindValues: [],
  }) as Row[]
  let superseded = 0
  for (const track of outside) {
    const title = normalizeTrackTitle(track.title)
    const providers = providerSet(track.providersFlat)
    const candidates = (store.query({
      query: 'SELECT id, title, artistName, providersFlat FROM media WHERE outside = 0 AND LOWER(artistName) = LOWER(?)',
      bindValues: [track.artistName],
    }) as Row[]).filter((row) =>
      normalizeArtist(row.artistName) === normalizeArtist(track.artistName) &&
      normalizeTrackTitle(row.title) === title &&
      [...providerSet(row.providersFlat)].some((p) => providers.has(p)),
    )
    if (candidates.length !== 1) continue
    store.commit(mediaEvents.outsideTrackSuperseded({ outsideId: track.id, libraryId: candidates[0].id }))
    superseded++
  }
  return superseded
}

/** Remove Outside tracks that are neither in the queue nor hearted. Returns how many. */
export function pruneOutsideTracks(store: LiveStore): number {
  const stale = (store.query({
    query: `SELECT id FROM media m WHERE m.outside = 1
      AND NOT EXISTS (SELECT 1 FROM queue_items q WHERE q.trackId = m.id)
      AND NOT EXISTS (SELECT 1 FROM favorites f WHERE f.mediaId = m.id)`,
    bindValues: [],
  }) as Array<{ id: string }>).map((row) => row.id)
  if (stale.length > 0) store.commit(mediaEvents.mediaBulkRemoved({ mediaIds: stale }))
  return stale.length
}
