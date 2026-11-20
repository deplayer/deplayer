import { Option, Schema } from 'effect'
import type { Cover, MediaRow, Stream } from '../../types/media'
import { parseGenresCsv } from '../../utils/genres'
import type { RowOf, mediaCellsRow } from '../library/rows'

export type MediaCells = RowOf<typeof mediaCellsRow>

const StreamSchema = Schema.Struct({
  service: Schema.String,
  uris: Schema.Array(Schema.Struct({ uri: Schema.String })),
})
const CoverSchema = Schema.Struct({ thumbnailUrl: Schema.String, fullUrl: Schema.String })

const decodeJsonObject = Schema.decodeOption(Schema.parseJson(Schema.Record({ key: Schema.String, value: Schema.Unknown })))
const decodeStream = Schema.decodeUnknownOption(StreamSchema)
const decodeCover = Schema.decodeOption(Schema.parseJson(CoverSchema))

/** The `stream` JSON column: provider key → stream entry; malformed entries are dropped. */
const parseStreams = (text: string): Record<string, Stream> => {
  const streams: Record<string, Stream> = {}
  const entries = Option.getOrElse(decodeJsonObject(text), () => ({}))
  for (const [key, value] of Object.entries(entries)) {
    const stream = decodeStream(value)
    if (Option.isSome(stream)) streams[key] = { service: stream.value.service, uris: [...stream.value.uris] }
  }
  return streams
}

/** The `cover` JSON column; null when absent or malformed. */
export const parseCover = (text: string | null): Cover | null =>
  text ? Option.getOrNull(Option.map(decodeCover(text), (c) => ({ thumbnailUrl: c.thumbnailUrl, fullUrl: c.fullUrl }))) : null

/**
 * A decoded `media` row (see `mediaCellsRow`) as the app's MediaRow: JSON
 * columns parsed and validated, the display genre list derived from the
 * comma-joined `genresFlat` (`media_genres` holds the exact membership).
 * Library rows carry no play count; hooks that show one overlay
 * playback_history counts (withPlayCounts).
 */
export function mediaFromCells(cells: MediaCells): MediaRow {
  return {
    id: cells.id,
    title: cells.title,
    artistId: cells.artistId,
    albumId: cells.albumId,
    artistName: cells.artistName,
    albumName: cells.albumName,
    type: cells.type,
    // Stored as NULL when unknown.
    duration: cells.duration ?? 0,
    playCount: 0,
    track: cells.track,
    discNumber: cells.discNumber,
    stream: parseStreams(cells.stream),
    cover: parseCover(cells.cover),
    genres: parseGenresCsv(cells.genresFlat),
    externalId: cells.externalId,
    shareUrl: cells.shareUrl,
    filePath: cells.filePath,
    genresFlat: cells.genresFlat,
    providersFlat: cells.providersFlat,
    outside: cells.outside,
  }
}
