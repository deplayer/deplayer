import { describe, expect, it } from 'vitest'
import {
  EMPTY_FILTER,
  buildCollectionClauses,
  collectionAllIdsSql,
  collectionCountSql,
  parseFilter,
  parseIds,
  type CollectionClauses,
  type Filter,
} from './collection'
import { makeTestLibrary, storeLibraryMedia } from '../../test-utils/library'
import type { LibraryClient } from './client'

const filter = (overrides: Partial<Filter> = {}): Filter => ({ ...EMPTY_FILTER, ...overrides })

describe('parseFilter', () => {
  it('returns the empty filter for null/undefined', () => {
    expect(parseFilter(null)).toEqual(EMPTY_FILTER)
    expect(parseFilter(undefined)).toEqual(EMPTY_FILTER)
  })

  it('accepts a canonical filter as-is', () => {
    const f = filter({ genres: ['Rock'], favorites: true })
    expect(parseFilter(f as unknown as Record<string, unknown>)).toEqual(f)
  })

  it('decodes legacy string-array favorites', () => {
    expect(parseFilter({ genres: [], types: [], artists: [], providers: [], favorites: ['true'] })).toMatchObject({ favorites: true })
    expect(parseFilter({ genres: [], types: [], artists: [], providers: [], favorites: ['false'] })).toMatchObject({ favorites: false })
  })

  it('drops missing and malformed categories', () => {
    const parsed = parseFilter({ genres: ['Rock'], types: 'audio' })
    expect(parsed).toEqual(filter({ genres: ['Rock'] }))
  })
})

describe('parseIds', () => {
  it('handles flat strings, id-rows, and garbage', () => {
    expect(parseIds(['a', { id: 'b' }, null, 42])).toEqual(['a', 'b'])
    expect(parseIds(undefined)).toEqual([])
  })
})

describe('buildCollectionClauses', () => {
  it('emits only the Outside exclusion for an empty filter without search', () => {
    const c = buildCollectionClauses(filter(), '', [])
    expect(c.where).toBe('+m.outside = 0')
    expect(c.genreJoin).toBe(false)
    expect(c.bindValues).toEqual([])
  })

  it('ORs within a category via IN lists', () => {
    const c = buildCollectionClauses(filter({ genres: ['Rock', 'Jazz'] }), '', [])
    expect(c.where).toBe('mg.genre IN (?,?) AND +m.outside = 0')
    expect(c.genreJoin).toBe(true)
    expect(c.bindValues).toEqual(['Rock', 'Jazz'])
  })

  it('ANDs across categories', () => {
    const c = buildCollectionClauses(filter({ artists: ['a1'], types: ['audio'] }), '', [])
    expect(c.where).toContain(' AND ')
    expect(c.where).toContain('m.artistId IN (?)')
    expect(c.where).toContain('m.type IN (?)')
  })

  it('short-circuits favorites-on with no favorites to an unsatisfiable predicate', () => {
    const c = buildCollectionClauses(filter({ favorites: true }), '', [])
    expect(c.where).toBe('1 = 0')
    expect(c.genreJoin).toBe(false)
  })

  it('ANDs the favorites id list with other categories', () => {
    const c = buildCollectionClauses(filter({ artists: ['a1'], favorites: true }), '', ['m1', 'm2'])
    expect(c.where).toContain('m.artistId IN (?)')
    expect(c.where).toContain('m.id IN (?,?)')
    expect(c.where).toContain(' AND ')
    expect(c.bindValues).toEqual(['a1', 'm1', 'm2'])
  })

  it('matches providers by exact CSV token, not substring', () => {
    const c = buildCollectionClauses(filter({ providers: ['sub'] }), '', [])
    // The comma padding is what makes ',sub,' unable to match 'subsonic'.
    expect(c.where).toContain("(',' || m.providersFlat || ',') LIKE ? ESCAPE '\\'")
    expect(c.bindValues[0]).toBe(',sub,')
  })

  it('ORs multiple providers', () => {
    const c = buildCollectionClauses(filter({ providers: ['sub', 'jam'] }), '', [])
    expect(c.where).toMatch(/\(.*LIKE.*OR.*LIKE.*\)/)
    expect(c.bindValues).toEqual([',sub,', ',jam,'])
  })
  it('ignores search terms shorter than 3 characters', () => {
    expect(buildCollectionClauses(filter(), 'ab', []).where).toBe('+m.outside = 0')
    expect(buildCollectionClauses(filter(), '  ', []).where).toBe('+m.outside = 0')
  })

  it('searches title, artist and album with a substring pattern', () => {
    const c = buildCollectionClauses(filter(), 'love', [])
    expect(c.where).toContain("m.title LIKE ? ESCAPE '\\'")
    expect(c.where).toContain("m.artistName LIKE ? ESCAPE '\\'")
    expect(c.where).toContain("m.albumName LIKE ? ESCAPE '\\'")
    expect(c.bindValues).toEqual(['%love%', '%love%', '%love%'])
  })

  it('escapes LIKE wildcards in the search term', () => {
    const c = buildCollectionClauses(filter(), '50%off_', [])
    expect(c.bindValues[0]).toBe('%50\\%off\\_%')
  })
})

describe('collection statements over a real library', () => {
  const seed = async () => {
    const lib = await makeTestLibrary()
    await storeLibraryMedia(lib, [
      { id: 'b', title: 'Bravo', genres: ['Rock', 'Jazz'] },
      { id: 'a', title: 'Alpha', genres: ['Rock'] },
      { id: 'c', title: 'Alpha', genres: ['Pop'], artist: { id: 'a2', name: 'Other' } },
      { id: 'away', title: 'Away', outside: true },
      { id: 'kept', title: 'Kept', outside: true },
    ])
    return lib
  }
  const ids = async (lib: LibraryClient, c: CollectionClauses) => {
    const s = collectionAllIdsSql(c)
    return parseIds(await lib.query(s.sql, s.binds))
  }
  const count = async (lib: LibraryClient, c: CollectionClauses) => {
    const s = collectionCountSql(c)
    const [row] = await lib.query<{ count: number }>(s.sql, s.binds)
    if (!row) throw new Error('count query returned no row')
    return row.count
  }

  it('orders by title then id and excludes Outside tracks', async () => {
    const lib = await seed()
    const c = buildCollectionClauses(filter(), '', ['kept'])
    expect(await ids(lib, c)).toEqual(['a', 'c', 'b'])
    expect(await count(lib, c)).toBe(3)
  })

  it('genre filters count each track once across the join', async () => {
    const lib = await seed()
    const c = buildCollectionClauses(filter({ genres: ['Rock', 'Jazz'] }), '', [])
    expect(await ids(lib, c)).toEqual(['a', 'b'])
    expect(await count(lib, c)).toBe(2)
  })

  it('combines categories with AND and the search term', async () => {
    const lib = await seed()
    expect(await ids(lib, buildCollectionClauses(filter({ artists: ['a1'] }), 'alp', []))).toEqual(['a'])
  })

  it('favorites filter passes favorite ids as binds and includes a hearted outside track', async () => {
    const lib = await seed()
    expect(await ids(lib, buildCollectionClauses(filter({ favorites: true }), '', ['kept', 'b']))).toEqual(['b', 'kept'])
  })
})
