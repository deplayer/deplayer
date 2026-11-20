/**
 * Outside track housekeeping (CONTEXT.md, Outside track): replace an
 * Outside track with its library copy once the Provider acquired it, and
 * drop Outside tracks nothing refers to any more.
 *
 * Media rows live in the Library cache; the queue and hearts that refer to
 * them live in LiveStore.
 */

import type { LiveStore } from '../../stores/livestore/accessor'
import { mediaEvents } from '../../stores/livestore/events/media'
import type { LibraryClient } from '../../stores/library/client'
import { removeMedia, supersedeOutside } from '../../stores/library/writer'
import { idRow, queryRows, rowOf, text } from '../../stores/library/rows'

/** Title key for matching copies: no case, punctuation or featured artists. */
export function normalizeTrackTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[([](?:feat|ft|featuring)\.?\s[^)\]]*[)\]]/g, ' ')
    .replace(/\s(?:feat|ft|featuring)\.?\s.*$/, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

const normalizeArtist = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const trackRow = rowOf('outside match', { id: text, title: text, artistName: text, providersFlat: text })

const providerSet = (flat: string) => new Set(flat.split(',').filter(Boolean))

const ids = (store: LiveStore, sql: string): string[] =>
  (store.query({ query: sql, bindValues: [] }) as Array<{ id: string | null }>).flatMap((r) => (r.id ? [r.id] : []))

/**
 * Supersede every Outside track that has exactly one library copy from the
 * same Provider (same artist and title once normalized). Ambiguous matches
 * are left alone. Returns how many were superseded.
 */
export async function supersedeOutsideTracks(store: LiveStore, library: LibraryClient): Promise<number> {
  // The playing track is left for the next track change: superseding it
  // would delete the row the player and views are showing.
  const playing = ids(store, 'SELECT currentTrackId AS id FROM queue WHERE currentTrackId IS NOT NULL')
  const outside = await queryRows(
    library,
    trackRow,
    `SELECT id, title, artistName, providersFlat FROM media WHERE outside = 1
     AND id NOT IN (${playing.map(() => '?').join(',') || "''"})`,
    playing,
  )
  let superseded = 0
  for (const track of outside) {
    const title = normalizeTrackTitle(track.title)
    const providers = providerSet(track.providersFlat)
    const candidates = (await queryRows(
      library,
      trackRow,
      'SELECT id, title, artistName, providersFlat FROM media WHERE outside = 0 AND LOWER(artistName) = LOWER(?)',
      [track.artistName],
    )).filter((row) =>
      normalizeArtist(row.artistName) === normalizeArtist(track.artistName) &&
      normalizeTrackTitle(row.title) === title &&
      [...providerSet(row.providersFlat)].some((p) => providers.has(p)),
    )
    const [match] = candidates
    if (candidates.length !== 1 || !match) continue
    store.commit(mediaEvents.outsideTrackSupersededUser({ outsideId: track.id, libraryId: match.id }))
    await supersedeOutside(library, track.id)
    superseded++
  }
  return superseded
}

/** Remove Outside tracks that are neither in the queue nor hearted. Returns how many. */
export async function pruneOutsideTracks(store: LiveStore, library: LibraryClient): Promise<number> {
  const referenced = new Set([
    ...ids(store, 'SELECT DISTINCT trackId AS id FROM queue_items'),
    ...ids(store, 'SELECT mediaId AS id FROM favorites'),
  ])
  const stale = (await queryRows(library, idRow, 'SELECT id FROM media WHERE outside = 1'))
    .map((row) => row.id)
    .filter((id) => !referenced.has(id))
  await removeMedia(library, stale)
  return stale.length
}
