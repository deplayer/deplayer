import type { LibraryRow, LibraryStatement, SqlValue } from './engine'
import type { LibraryTable } from './schema'

export type LibraryRequest =
  | { id: number; op: 'query'; sql: string; binds: readonly SqlValue[] }
  | { id: number; op: 'write'; statements: readonly LibraryStatement[]; tables: readonly LibraryTable[] }
  | { id: number; op: 'reset' }

export type LibraryResponse =
  | { id: number; ok: true; rows: LibraryRow[] }
  | { id: number; ok: false; error: string; damaged?: boolean }

/** Posted by the worker after a write, and on the BroadcastChannel for other tabs. */
export interface LibraryChanged {
  type: 'changed'
  tables: readonly LibraryTable[]
}

export const LIBRARY_CHANNEL = 'deplayer-library'
export const LIBRARY_FILE = 'deplayer-library.sqlite'
