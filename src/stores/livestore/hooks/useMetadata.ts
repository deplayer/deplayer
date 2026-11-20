import { useMemo } from 'react'
import { useLibraryQuery } from '../../library/hooks'

/**
 * Metadata Hooks — bounded DISTINCT and COUNT queries over the Library cache
 * for filters, facets and stats. Empty or 0 until the first result lands.
 */

const distinctTrimmed = (rows: ReadonlyArray<{ value: unknown }>): string[] => {
  const seen = new Set<string>()
  for (const row of rows) {
    const v = typeof row.value === 'string' ? row.value.trim() : ''
    if (v.length > 0) seen.add(v)
  }
  return Array.from(seen).sort()
}

export const useAvailableGenres = (): string[] => {
  const { rows } = useLibraryQuery<{ value: string }>(
    'SELECT DISTINCT TRIM(genre) AS value FROM media_genres WHERE LENGTH(TRIM(genre)) > 0 ORDER BY value',
    [],
    ['media_genres'],
  )
  return useMemo(() => distinctTrimmed(rows), [rows])
}

export const useAvailableProviders = (): string[] => {
  const { rows } = useLibraryQuery<{ value: string }>(
    `SELECT DISTINCT providersFlat AS value FROM media WHERE providersFlat <> '' AND outside = 0`,
    [],
    ['media'],
  )
  // providersFlat is a CSV: split before de-duplicating.
  return useMemo(() => distinctTrimmed(rows.flatMap((r) => (typeof r.value === 'string' ? r.value.split(',') : [])).map((value) => ({ value }))), [rows])
}

export const useAvailableTypes = (): string[] => {
  const { rows } = useLibraryQuery<{ value: string }>(
    'SELECT DISTINCT TRIM(type) AS value FROM media WHERE LENGTH(TRIM(type)) > 0 AND outside = 0 ORDER BY value',
    [],
    ['media'],
  )
  return useMemo(() => distinctTrimmed(rows), [rows])
}

/** A COUNT(*) over the library; undefined until the first answer lands. */
const useCount = (sql: string, table: 'media' | 'artists' | 'albums'): number | undefined => {
  const { rows, loading } = useLibraryQuery<{ n: number }>(sql, [], [table])
  return loading ? undefined : Number(rows[0]?.n ?? 0)
}

export const useMediaCount = (): number | undefined => useCount('SELECT COUNT(*) AS n FROM media WHERE outside = 0', 'media')

export const useArtistsCount = (): number | undefined => useCount('SELECT COUNT(*) AS n FROM artists', 'artists')

export const useAlbumsCount = (): number | undefined => useCount('SELECT COUNT(*) AS n FROM albums', 'albums')
