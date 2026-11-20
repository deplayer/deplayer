import { queryDb, Schema } from '@livestore/livestore'
import { useMemo } from 'react'
import type { LiveStore } from '../accessor'
import { useAppStore } from '../store'
import type { MediaRow } from '../../../types/media'

const countsSchema = Schema.Array(Schema.Struct({ mediaId: Schema.String, n: Schema.Number }))

/** Plays per media id, from playback_history (the only record of plays). */
const playCountsQuery = queryDb(
  { query: 'SELECT mediaId, COUNT(*) AS n FROM playback_history GROUP BY mediaId', schema: countsSchema },
  { label: 'playCounts' },
)

const toMap = (rows: ReadonlyArray<{ mediaId: string; n: number }>) => new Map(rows.map((r) => [r.mediaId, r.n]))

export const usePlayCounts = (): ReadonlyMap<string, number> => {
  const store = useAppStore()
  const rows = store.useQuery(playCountsQuery)
  return useMemo(() => toMap(rows), [rows])
}

export const readPlayCounts = (store: LiveStore): Map<string, number> => toMap(store.query(playCountsQuery))

/** Rows with `playCount` taken from playback_history. */
export const withPlayCounts = (rows: readonly MediaRow[], counts: ReadonlyMap<string, number>): MediaRow[] =>
  rows.map((row) => {
    const playCount = counts.get(row.id) ?? 0
    return row.playCount === playCount ? row : { ...row, playCount }
  })
