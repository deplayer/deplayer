import SQLiteESMFactory from '@livestore/wa-sqlite/dist/wa-sqlite.node.mjs'
import * as SQLite from '@livestore/wa-sqlite'
import { LibraryEngine, type LibraryEngineOptions } from '../stores/library/engine'
import { makeInProcessClient, type LibraryClient } from '../stores/library/client'

let sqlitePromise: Promise<ReturnType<typeof SQLite.Factory>> | null = null

/**
 * A real in-memory Library cache (node wa-sqlite build) behind the same
 * LibraryClient interface the app uses. Subscribers fire synchronously
 * after each write.
 */
export const makeTestLibrary = async (options: LibraryEngineOptions = {}): Promise<LibraryClient> => {
  sqlitePromise ??= SQLiteESMFactory().then((module: unknown) => SQLite.Factory(module))
  const sqlite3 = await sqlitePromise
  const db = await sqlite3.open_v2(':memory:')
  const engine = new LibraryEngine(sqlite3, db)
  engine.prepare(options)
  return makeInProcessClient(engine)
}
