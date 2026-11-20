import type { SQLiteAPI } from '@livestore/wa-sqlite'
import { LIBRARY_DDL, LIBRARY_SCHEMA_VERSION } from './schema'

export type SqlValue = string | number | null

export interface LibraryStatement {
  sql: string
  binds?: readonly SqlValue[]
}

export type LibraryRow = Record<string, SqlValue>

export interface LibraryEngineOptions {
  /** Test seam: replaces `PRAGMA quick_check`. */
  quickCheck?: () => string
}

/**
 * Synchronous access to one open library database. The browser worker and
 * the node test harness both drive this; only how the connection is opened
 * differs.
 */
export class LibraryEngine {
  constructor(
    private readonly sqlite3: SQLiteAPI,
    private readonly db: number,
  ) {}

  /** Runs one statement and returns its rows as objects. */
  query(sql: string, binds: readonly SqlValue[] = []): LibraryRow[] {
    const rows: LibraryRow[] = []
    for (const stmt of this.sqlite3.statements(this.db, sql, { unscoped: true })) {
      try {
        if (binds.length > 0) this.sqlite3.bind_collection(stmt, [...binds])
        let columns: string[] | undefined
        while (this.sqlite3.step(stmt) === 100 /* SQLITE_ROW */) {
          columns ??= this.sqlite3.column_names(stmt)
          const values = this.sqlite3.row(stmt)
          const row: LibraryRow = {}
          for (let i = 0; i < columns.length; i++) row[columns[i]] = values[i] as SqlValue
          rows.push(row)
        }
      } finally {
        this.sqlite3.finalize(stmt)
      }
    }
    return rows
  }

  /** Runs every statement in one transaction; any failure rolls all back. */
  write(statements: readonly LibraryStatement[]): void {
    this.query('BEGIN IMMEDIATE')
    try {
      for (const s of statements) this.query(s.sql, s.binds)
      this.query('COMMIT')
    } catch (error) {
      this.query('ROLLBACK')
      throw error
    }
  }

  /**
   * Pragmas, health check and schema. The library is a cache: durability is
   * traded for speed (no fsync), but the rollback journal stays on disk so a
   * tab killed mid-write recovers instead of corrupting the file. A damaged
   * or outdated schema is rebuilt empty (the next Provider sync refills it,
   * since sync_state goes with it).
   */
  prepare(options: LibraryEngineOptions = {}): void {
    this.query('PRAGMA journal_mode=DELETE')
    this.query('PRAGMA synchronous=OFF')
    const check = options.quickCheck?.() ?? String(this.query('PRAGMA quick_check')[0]?.quick_check ?? '')
    const version = check === 'ok' ? this.schemaVersion() : null
    if (version !== LIBRARY_SCHEMA_VERSION) this.rebuild()
  }

  /** Drops every table and recreates the schema empty. */
  rebuild(): void {
    const tables = this.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    this.write([
      ...tables.map((t) => ({ sql: `DROP TABLE IF EXISTS "${String(t.name)}"` })),
      { sql: 'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)' },
      ...LIBRARY_DDL.map((sql) => ({ sql })),
      { sql: `INSERT INTO meta (key, value) VALUES ('schema_version', ?)`, binds: [String(LIBRARY_SCHEMA_VERSION)] },
    ])
  }

  private schemaVersion(): number | null {
    try {
      const value = this.query(`SELECT value FROM meta WHERE key = 'schema_version'`)[0]?.value
      return value === undefined || value === null ? null : Number(value)
    } catch {
      return null
    }
  }
}
