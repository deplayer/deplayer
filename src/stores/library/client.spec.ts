import { describe, it, expect, vi } from 'vitest'
import { makeTestLibrary } from '../../test-utils/library'

const artistRow = (id: string) => ({
  sql: 'INSERT INTO artists (id, name, createdAt, updatedAt) VALUES (?, ?, 0, 0)',
  binds: [id, `Artist ${id}`],
})

describe('LibraryClient', () => {
  it('write runs all statements in one transaction', async () => {
    const lib = await makeTestLibrary()
    await expect(
      lib.write([artistRow('a1'), { sql: 'INSERT INTO no_such_table VALUES (1)' }], ['artists']),
    ).rejects.toThrow()
    expect(await lib.query('SELECT id FROM artists')).toEqual([])
  })

  it('returns rows as objects with positional binds', async () => {
    const lib = await makeTestLibrary()
    await lib.write([artistRow('a1'), artistRow('a2')], ['artists'])
    expect(await lib.query<{ id: string }>('SELECT id FROM artists WHERE id = ?', ['a2'])).toEqual([{ id: 'a2' }])
  })

  it('subscribe fires for written tables only', async () => {
    const lib = await makeTestLibrary()
    const onMedia = vi.fn()
    const onSync = vi.fn()
    lib.subscribe(['artists'], onMedia)
    lib.subscribe(['sync_state'], onSync)
    await lib.write([artistRow('a1')], ['artists'])
    expect(onMedia).toHaveBeenCalledTimes(1)
    expect(onSync).not.toHaveBeenCalled()
  })

  it('unsubscribe stops notifications', async () => {
    const lib = await makeTestLibrary()
    const listener = vi.fn()
    const unsubscribe = lib.subscribe(['artists'], listener)
    unsubscribe()
    await lib.write([artistRow('a1')], ['artists'])
    expect(listener).not.toHaveBeenCalled()
  })

  it('corrupt file is recreated empty', async () => {
    const lib = await makeTestLibrary({ quickCheck: () => 'database disk image is malformed' })
    expect(await lib.query('SELECT name FROM sqlite_master WHERE type = ? AND name = ?', ['table', 'media'])).toEqual([
      { name: 'media' },
    ])
    expect(await lib.query('SELECT id FROM artists')).toEqual([])
  })

  it('reset drops rows and sync_state', async () => {
    const lib = await makeTestLibrary()
    await lib.write(
      [
        artistRow('a1'),
        { sql: 'INSERT INTO sync_state (id, updatedAt) VALUES (?, 0)', binds: ['subsonic'] },
      ],
      ['artists', 'sync_state'],
    )
    const listener = vi.fn()
    lib.subscribe(['sync_state'], listener)
    await lib.reset()
    expect(await lib.query('SELECT id FROM artists')).toEqual([])
    expect(await lib.query('SELECT id FROM sync_state')).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
