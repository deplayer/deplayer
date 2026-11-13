/**
 * Radio track selection (CONTEXT.md, Radio). Asks the anchor track's
 * Subsonic server for similar songs when it offers a radio (Octo), which may
 * include Outside tracks; otherwise, or when that fails, picks similar
 * tracks from the library.
 */

import type { LiveStore } from '../../stores/livestore/accessor'
import { mediaEvents } from '../../stores/livestore/events/media'
import { partitionSyncBatch, type ExistingMediaRow } from '../../stores/livestore/services/mediaDiff'
import { toEventPayload } from '../../stores/livestore/services/BatchedMediaCommitter'
import type { SettingsShape } from '../settings/shape'
import type { MediaRow } from '../../types/media'
import type { NormalizedMedia } from '../../utils/normalizeMedia'
import SubsonicApiProvider from '../../providers/SubsonicApiProvider'
import LastfmProvider from '../../providers/LastfmProvider'
import { subsonicTrackRef } from '../Subsonic/trackRef'
import { hasOctoRadio } from '../Subsonic/subsonicApi'

/** How many suggestions to ask the server for; the excess absorbs repeats. */
const SERVER_FETCH = 40
const PER_ARTIST = 2

export interface RadioDeps {
  /** Server radio for the anchor, or null when its server offers none. */
  similarFromServer(anchor: MediaRow, count: number): Promise<NormalizedMedia[] | null>
  /** Store suggested tracks so queue items can reference them. */
  commitMedia(items: NormalizedMedia[]): Promise<void>
  /** Library track ids similar to the anchor, none of them in `exclude`. */
  localCandidates(anchor: MediaRow, exclude: ReadonlySet<string>, count: number): Promise<string[]>
}

/**
 * Up to `count` new radio track ids for `anchor`, skipping `exclude` (tracks
 * the Radio already placed or the queue already holds) and the anchor.
 */
export async function fetchRadioBatch(
  deps: RadioDeps,
  anchor: MediaRow,
  exclude: ReadonlySet<string>,
  count: number,
): Promise<string[]> {
  const used = new Set(exclude).add(anchor.id)
  try {
    const server = await deps.similarFromServer(anchor, SERVER_FETCH)
    if (server) {
      const fresh: NormalizedMedia[] = []
      for (const item of server) {
        if (fresh.length >= count) break
        if (used.has(item.media.id)) continue
        used.add(item.media.id)
        fresh.push(item)
      }
      if (fresh.length > 0) {
        await deps.commitMedia(fresh)
        return fresh.map((item) => item.media.id)
      }
    }
  } catch (error) {
    console.warn('[radio] Server radio failed; using the library instead:', error)
  }
  return deps.localCandidates(anchor, used, count)
}

type IdRow = { id: string; artistId?: string }

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',')

/** Keep at most PER_ARTIST tracks per artist, in order. */
const capPerArtist = (rows: readonly IdRow[]): string[] => {
  const seen = new Map<string, number>()
  const ids: string[] = []
  for (const row of rows) {
    const n = seen.get(row.artistId ?? '') ?? 0
    if (n >= PER_ARTIST) continue
    seen.set(row.artistId ?? '', n + 1)
    ids.push(row.id)
  }
  return ids
}

/**
 * Library tracks similar to the anchor, best first: tracks by Last.fm's
 * similar artists, then other artists sharing its genres, then the anchor's
 * own artist, then anything from the library so the radio never runs dry.
 * Outside tracks are never candidates.
 */
export async function localRadioCandidates(
  store: LiveStore,
  anchor: MediaRow,
  exclude: ReadonlySet<string>,
  count: number,
  similarArtistNames: readonly string[],
): Promise<string[]> {
  const query = (sql: string, binds: readonly (string | number)[]) =>
    store.query({ query: sql, bindValues: [...binds] }) as IdRow[]
  const pool = count * 3

  const bySimilarArtists = similarArtistNames.length === 0 ? [] : capPerArtist(query(
    `SELECT id, artistId FROM media WHERE outside = 0 AND artistName IN (${placeholders(similarArtistNames.length)}) ORDER BY RANDOM() LIMIT ?`,
    [...similarArtistNames, pool],
  ))
  const genres = anchor.genres ?? []
  const byGenre = genres.length === 0 ? [] : capPerArtist(query(
    `SELECT m.id AS id, m.artistId AS artistId FROM media m INNER JOIN media_genres mg ON mg.mediaId = m.id
     WHERE m.outside = 0 AND m.artistId <> ? AND mg.genre IN (${placeholders(genres.length)})
     GROUP BY m.id ORDER BY COUNT(*) DESC, RANDOM() LIMIT ?`,
    [anchor.artistId, ...genres, pool],
  ))
  const bySameArtist = query(
    'SELECT id FROM media WHERE outside = 0 AND artistId = ? ORDER BY RANDOM() LIMIT ?',
    [anchor.artistId, PER_ARTIST + 1],
  ).map((row) => row.id)
  const anything = query('SELECT id FROM media WHERE outside = 0 ORDER BY RANDOM() LIMIT ?', [pool]).map((row) => row.id)

  const picked: string[] = []
  const used = new Set(exclude).add(anchor.id)
  for (const id of [...bySimilarArtists, ...byGenre, ...bySameArtist, ...anything]) {
    if (picked.length >= count) break
    if (used.has(id)) continue
    used.add(id)
    picked.push(id)
  }
  return picked
}

/**
 * Store radio tracks with the sync partition rules: new ids are added, a
 * library copy replaces an Outside row, an Outside track never replaces a
 * library row. Commits immediately (unlike the debounced sync committer),
 * since the queue will reference these ids right away. Never supersedes:
 * that would delete ids the caller is about to queue.
 */
export async function commitRadioMedia(store: LiveStore, items: readonly NormalizedMedia[]): Promise<void> {
  if (items.length === 0) return
  const rows = store.query({
    query: `SELECT id, type, duration, discNumber, genresFlat, providersFlat, externalId, shareUrl, filePath, outside FROM media WHERE id IN (${placeholders(items.length)})`,
    bindValues: items.map((item) => item.media.id),
  }) as ExistingMediaRow[]
  const { newItems, changedItems } = partitionSyncBatch(items, new Map(rows.map((row) => [row.id, row])))
  const library = (list: readonly NormalizedMedia[]) => list.filter((item) => !item.media.outside)
  const outside = [...newItems, ...changedItems].filter((item) => item.media.outside)
  const events = [
    ...(library(newItems).length > 0 ? [mediaEvents.mediaBulkAdded({ media: library(newItems).map(toEventPayload) })] : []),
    ...(library(changedItems).length > 0 ? [mediaEvents.mediaBulkUpdated({ media: library(changedItems).map(toEventPayload) })] : []),
    ...(outside.length > 0 ? [mediaEvents.outsideMediaStored({ media: outside.map(toEventPayload) })] : []),
  ]
  if (events.length > 0) store.commit(...events)
}

/** Production dependencies: the anchor's own server, the store, Last.fm. */
export function createRadioDeps(store: LiveStore, settings: SettingsShape): RadioDeps {
  return {
    async similarFromServer(anchor, count) {
      const ref = subsonicTrackRef(anchor)
      if (!ref || !(await hasOctoRadio(ref))) return null
      const provider = new SubsonicApiProvider({ baseUrl: ref.baseUrl, user: ref.auth.u, password: ref.auth.p }, 'subsonic')
      return provider.getSimilarSongs2(ref.id, count)
    },
    commitMedia: (items) => commitRadioMedia(store, items),
    async localCandidates(anchor, exclude, count) {
      const lastfm = settings.app.lastfm
      const names = lastfm?.enabled && lastfm.apikey
        ? await new LastfmProvider(lastfm, 'lastfm').searchSimilarArtists(anchor.artistName).catch(() => [])
        : []
      return localRadioCandidates(store, anchor, exclude, count, names)
    },
  }
}
