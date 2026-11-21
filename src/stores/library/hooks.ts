import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { LibraryClient, LibraryTable, SqlValue } from './client'
import { LibraryContext } from './context'
import { mediaFromCells } from '../livestore/transformMedia'
import type { MediaRow } from '../../types/media'
import { decodeRows, mediaCellsRow, type RowDecoder } from './rows'

export const useLibrary = (): LibraryClient => {
  const client = useContext(LibraryContext)
  if (!client) throw new Error('useLibrary must be used inside LibraryProvider')
  return client
}

export interface LibraryQueryResult<T> {
  rows: T[]
  /** True until the first result for the current query lands. */
  loading: boolean
  /** False while `rows` still answer a previous sql/binds (kept to avoid flicker). */
  current: boolean
}

const IDLE: LibraryQueryResult<never> = { rows: [], loading: false, current: true }

/**
 * Live library query: re-runs when one of `tables` is written. Keeps the
 * previous rows while a refetch is in flight (no flicker), drops responses
 * for a query that has since changed, and coalesces bursts of change
 * notifications into one refetch. `sql === null` is idle. Rows are decoded
 * with `decoder`; rows that don't fit it are dropped.
 */
export function useLibraryQuery<T>(
  decoder: RowDecoder<T>,
  sql: string | null,
  binds: readonly SqlValue[],
  tables: readonly LibraryTable[],
): LibraryQueryResult<T> {
  const client = useLibrary()
  const key = sql === null ? null : `${sql}\u0000${JSON.stringify(binds)}`
  const [state, setState] = useState<{ key: string | null; rows: T[]; loading: boolean }>({ key: null, rows: [], loading: sql !== null })
  // Latest inputs for the effect, which keys on `key` and `tables` only.
  const input = useRef({ decoder, sql, binds })
  input.current = { decoder, sql, binds }
  const tablesKey = tables.join(',')

  useEffect(() => {
    if (key === null) return
    let cancelled = false
    let queued = false
    const run = () => {
      const { decoder: decode, sql: text, binds: values } = input.current
      if (text === null) return
      client.query(text, values).then(
        (rows) => {
          if (!cancelled) setState({ key, rows: decodeRows(decode, rows), loading: false })
        },
        () => {
          if (!cancelled) setState((prev) => ({ ...prev, key, loading: false }))
        },
      )
    }
    setState((prev) => (prev.key === key ? prev : { ...prev, loading: prev.key === null }))
    run()
    const unsubscribe = client.subscribe(tablesKey.split(',') as LibraryTable[], () => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (!cancelled) run()
      })
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [client, key, tablesKey])

  return key === null ? IDLE : { rows: state.rows, loading: state.loading, current: state.key === key }
}

const MEDIA_ONLY: readonly LibraryTable[] = ['media']

/** Media rows for a library query (JSON columns parsed), live on `media` writes. */
export function useMediaRows(sql: string | null, binds: readonly SqlValue[]): MediaRow[] {
  const { rows } = useLibraryQuery(mediaCellsRow, sql, binds, MEDIA_ONLY)
  return useMemo(() => rows.map(mediaFromCells), [rows])
}
