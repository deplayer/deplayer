/// <reference lib="webworker" />
import SQLiteESMFactory from '@livestore/wa-sqlite/dist/wa-sqlite.mjs'
import * as SQLite from '@livestore/wa-sqlite'
import { OPFSCoopSyncVFS } from '@livestore/wa-sqlite/src/examples/OPFSCoopSyncVFS.js'
import { LibraryEngine } from './engine'
import { LIBRARY_CHANNEL, LIBRARY_FILE, type LibraryChanged, type LibraryRequest, type LibraryResponse } from './protocol'
import { LIBRARY_TABLES } from './schema'

/**
 * Library cache worker: one wa-sqlite connection per tab on OPFS.
 * OPFSCoopSyncVFS hands the file between tabs' connections; an operation that
 * finds it held elsewhere fails with SQLITE_BUSY after queueing the handoff in
 * `module.retryOps`, so every request is retried once those settle.
 */
const VFS_NAME = 'deplayer-library'
const SQLITE_BUSY = 5

type RetryModule = { retryOps: Promise<unknown>[] }

const channel = new BroadcastChannel(LIBRARY_CHANNEL)

const open = async () => {
  const module = await SQLiteESMFactory()
  const sqlite3 = SQLite.Factory(module)
  const vfs = await OPFSCoopSyncVFS.create(VFS_NAME, module)
  sqlite3.vfs_register(vfs as never, true)
  const openDb = () =>
    sqlite3.open_v2(LIBRARY_FILE, SQLite.SQLITE_OPEN_CREATE | SQLite.SQLITE_OPEN_READWRITE, VFS_NAME)
  let db: number
  try {
    db = await openDb()
  } catch {
    // Unopenable file: it is a cache, start over.
    const root = await navigator.storage.getDirectory()
    await root.removeEntry(LIBRARY_FILE).catch(() => undefined)
    db = await openDb()
  }
  const engine = new LibraryEngine(sqlite3, db)
  await withRetry(module as RetryModule, () => engine.prepare())
  return { engine, module: module as RetryModule }
}

const isBusy = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === SQLITE_BUSY

async function withRetry<T>(module: RetryModule, run: () => T): Promise<T> {
  for (;;) {
    try {
      return run()
    } catch (error) {
      if (!isBusy(error) || module.retryOps.length === 0) throw error
      await Promise.all(module.retryOps)
      module.retryOps = []
    }
  }
}

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26

const isDamaged = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error.code === SQLITE_CORRUPT || error.code === SQLITE_NOTADB)

const ready = open()

// The page's own BroadcastChannel receives this too (only the sending object
// is excluded), so one channel post reaches every tab exactly once.
const announce = (changed: LibraryChanged) => {
  channel.postMessage(changed)
}

self.addEventListener('message', (event: MessageEvent<LibraryRequest>) => {
  const request = event.data
  void (async () => {
    let response: LibraryResponse
    try {
      const { engine, module } = await ready
      if (request.op === 'query') {
        response = { id: request.id, ok: true, rows: await withRetry(module, () => engine.query(request.sql, request.binds)) }
      } else if (request.op === 'write') {
        await withRetry(module, () => engine.write(request.statements))
        response = { id: request.id, ok: true, rows: [] }
        announce({ type: 'changed', tables: request.tables })
      } else {
        await withRetry(module, () => engine.rebuild())
        response = { id: request.id, ok: true, rows: [] }
        announce({ type: 'changed', tables: LIBRARY_TABLES })
      }
    } catch (error) {
      // A damaged file is reported, not repaired here: only terminating this
      // worker releases its OPFS handles so the client can delete the file.
      response = { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error), damaged: isDamaged(error) }
    }
    self.postMessage(response)
  })()
})
