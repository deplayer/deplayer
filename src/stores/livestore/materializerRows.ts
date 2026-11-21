import { Schema } from '@livestore/livestore'

/**
 * Decoders for the raw SQL reads materializers make through their `query`
 * context (typed `ReadonlyArray<unknown>` by LiveStore). Cells are as stored:
 * json columns arrive as text.
 */

export const decodeQueueHeads = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ id: Schema.String, currentTrackId: Schema.NullOr(Schema.String), radio: Schema.NullOr(Schema.String) })),
)

export const decodeRadioCells = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ radio: Schema.NullOr(Schema.String) })))

export const decodePositions = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ position: Schema.Number })))

export const decodeCount = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ n: Schema.Number })))
