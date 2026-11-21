import { describe, it, expect } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { makeTestLibrary } from '../../test-utils/library'
import type { LibraryClient } from './client'
import { useLibraryQuery } from './hooks'
import { idRow, rowOf, text } from './rows'
import { LibraryProvider } from './LibraryProvider'

const insertArtist = (lib: LibraryClient, id: string) =>
  lib.write([{ sql: 'INSERT INTO artists (id, name, createdAt, updatedAt) VALUES (?, ?, 0, 0)', binds: [id, id] }], ['artists'])

const wrapperFor = (client: LibraryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <LibraryProvider client={client}>{children}</LibraryProvider>
  }

describe('useLibraryQuery', () => {
  it('re-runs when a subscribed table changes', async () => {
    const lib = await makeTestLibrary()
    const { result } = renderHook(() => useLibraryQuery(idRow, 'SELECT id FROM artists ORDER BY id', [], ['artists']), {
      wrapper: wrapperFor(lib),
    })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.rows).toEqual([])
    await act(() => insertArtist(lib, 'a1'))
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'a1' }]))
  })

  it('ignores changes to other tables', async () => {
    const lib = await makeTestLibrary()
    let runs = 0
    const counting: LibraryClient = { ...lib, query: (sql, binds) => ((runs += 1), lib.query(sql, binds)) }
    const { result } = renderHook(() => useLibraryQuery(idRow, 'SELECT id FROM albums', [], ['albums']), { wrapper: wrapperFor(counting) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(() => insertArtist(lib, 'a1'))
    expect(runs).toBe(1)
  })

  it('keeps previous rows while refetching', async () => {
    const lib = await makeTestLibrary()
    await insertArtist(lib, 'a1')
    await insertArtist(lib, 'a2')
    const { result, rerender } = renderHook(
      ({ id }) => useLibraryQuery(idRow, 'SELECT id FROM artists WHERE id = ?', [id], ['artists']),
      { wrapper: wrapperFor(lib), initialProps: { id: 'a1' } },
    )
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'a1' }]))
    rerender({ id: 'a2' })
    expect(result.current.rows).toEqual([{ id: 'a1' }])
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'a2' }]))
  })

  it('ignores a stale response after binds change', async () => {
    const lib = await makeTestLibrary()
    await insertArtist(lib, 'a1')
    await insertArtist(lib, 'a2')
    const gates: Array<() => void> = []
    const slowFirst: LibraryClient = {
      ...lib,
      query: async (sql, binds) => {
        const rows = await lib.query(sql, binds)
        if (binds?.[0] === 'a1') await new Promise<void>((resolve) => gates.push(resolve))
        return rows
      },
    }
    const { result, rerender } = renderHook(
      ({ id }) => useLibraryQuery(idRow, 'SELECT id FROM artists WHERE id = ?', [id], ['artists']),
      { wrapper: wrapperFor(slowFirst), initialProps: { id: 'a1' } },
    )
    rerender({ id: 'a2' })
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'a2' }]))
    await act(async () => gates.forEach((release) => release()))
    expect(result.current.rows).toEqual([{ id: 'a2' }])
  })

  it('drops rows that do not fit the decoder', async () => {
    const lib = await makeTestLibrary()
    await insertArtist(lib, 'a1')
    await insertArtist(lib, 'a2')
    const named = rowOf('namedArtist', { id: text, name: text })
    const { result } = renderHook(
      () => useLibraryQuery(named, "SELECT id, CASE WHEN id = 'a2' THEN NULL ELSE name END AS name FROM artists ORDER BY id", [], ['artists']),
      { wrapper: wrapperFor(lib) },
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.rows).toEqual([{ id: 'a1', name: 'a1' }])
  })

  it('null sql is idle and returns no rows', async () => {
    const lib = await makeTestLibrary()
    const { result } = renderHook(() => useLibraryQuery(idRow, null, [], ['artists']), { wrapper: wrapperFor(lib) })
    expect(result.current).toEqual({ rows: [], loading: false, current: true })
  })
})
