import type { LibraryRow, SqlValue } from './engine'
import type { LibraryClient } from './client'
import { createLogger } from '../../utils/logger'

/**
 * Row decoders: the typed boundary between raw SQLite rows and app code.
 *
 * Every library read names the shape it expects; a row whose cells don't
 * match is dropped (and logged once per decoder) instead of flowing on as a
 * type that lies. Decoders are plain functions, cheap enough for the
 * whole-library reads (tens of thousands of rows) that run on the main thread.
 */

const logger = createLogger({ namespace: 'library-rows' })

const INVALID: unique symbol = Symbol('invalid')

/** One cell → T, or INVALID when the stored value doesn't fit. */
type Column<T> = (value: SqlValue | undefined) => T | typeof INVALID

export const text: Column<string> = (v) => (typeof v === 'string' ? v : INVALID)

export const num: Column<number> = (v) => (typeof v === 'number' ? v : INVALID)

/** SQLite boolean: stored as 0/1. */
export const bool: Column<boolean> = (v) => (v === 1 ? true : v === 0 ? false : INVALID)

const oneOf =
  <L extends string>(...values: readonly L[]): Column<L> =>
  (v) =>
    typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as L) : INVALID

/** NULL (or an absent column) → null; anything else must fit `column`. */
export const nullable =
  <T>(column: Column<T>): Column<T | null> =>
  (v) =>
    v === null || v === undefined ? null : column(v)

type Shape = Record<string, Column<unknown>>

type Decoded<S extends Shape> = { [K in keyof S]: S[K] extends Column<infer T> ? T : never }

/** The value type a decoder produces. */
export type RowOf<D> = D extends RowDecoder<infer A> ? A : never

export interface RowDecoder<A> {
  readonly name: string
  /** The decoded row, or the first column that didn't fit. */
  decode(row: LibraryRow): { ok: true; value: A } | { ok: false; column: string; value: SqlValue | undefined }
}

export const rowOf = <S extends Shape>(name: string, shape: S): RowDecoder<Decoded<S>> => {
  const columns = Object.entries(shape)
  return {
    name,
    decode(row) {
      const value: Record<string, unknown> = {}
      for (const [key, column] of columns) {
        const cell = column(row[key])
        if (cell === INVALID) return { ok: false, column: key, value: row[key] }
        value[key] = cell
      }
      // Every key of S was checked against its column above.
      return { ok: true, value: value as Decoded<S> }
    },
  }
}

const warned = new Set<string>()

/** Decodes `rows`, dropping (and logging once per decoder) rows that don't fit. */
export const decodeRows = <A>(decoder: RowDecoder<A>, rows: readonly LibraryRow[]): A[] => {
  const out: A[] = []
  let dropped = 0
  let first: { column: string; value: SqlValue | undefined } | undefined
  for (const row of rows) {
    const result = decoder.decode(row)
    if (result.ok) out.push(result.value)
    else {
      dropped++
      first ??= result
    }
  }
  if (first && !warned.has(decoder.name)) {
    warned.add(decoder.name)
    logger.error(`${decoder.name}: dropped ${dropped} row(s); column "${first.column}" held ${JSON.stringify(first.value)}`)
  }
  return out
}

/** One library query, decoded. */
export const queryRows = async <A>(
  lib: Pick<LibraryClient, 'query'>,
  decoder: RowDecoder<A>,
  sql: string,
  binds: readonly SqlValue[] = [],
): Promise<A[]> => decodeRows(decoder, await lib.query(sql, binds))

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export const idRow = rowOf('id', { id: text })

export const countRow = rowOf('count', { n: num })

export const artistRow = rowOf('artists', { id: text, name: text, createdAt: num, updatedAt: num })

/** Album row joined with its artist's name (ALBUM_SELECT). */
export const albumRow = rowOf('albums', {
  id: text,
  name: text,
  artistId: text,
  artistName: nullable(text),
  thumbnailUrl: nullable(text),
  year: nullable(num),
  createdAt: num,
  updatedAt: num,
})

/** Every `media` column as stored (JSON as text, booleans as 0/1). */
export const mediaCellsRow = rowOf('media', {
  id: text,
  title: text,
  artistId: text,
  albumId: text,
  type: oneOf('audio', 'video'),
  duration: nullable(num),
  track: nullable(num),
  discNumber: nullable(num),
  stream: text,
  cover: nullable(text),
  externalId: nullable(text),
  shareUrl: nullable(text),
  filePath: nullable(text),
  artistName: text,
  albumName: text,
  genresFlat: text,
  providersFlat: text,
  outside: bool,
  createdAt: num,
  updatedAt: num,
})
