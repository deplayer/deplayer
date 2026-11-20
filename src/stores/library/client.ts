import type { LibraryEngine, LibraryRow, LibraryStatement, SqlValue } from './engine'
import { LIBRARY_CHANNEL, type LibraryChanged, type LibraryRequest, type LibraryResponse } from './protocol'
import { LIBRARY_TABLES, type LibraryTable } from './schema'

export type { LibraryStatement, SqlValue, LibraryRow } from './engine'
export type { LibraryTable } from './schema'

/** Async access to the Library cache (CONTEXT.md). Binds are positional. */
export interface LibraryClient {
  query<T = LibraryRow>(sql: string, binds?: readonly SqlValue[]): Promise<T[]>
  /** One transaction; `tables` are the tables it writes (drives notifications). */
  write(statements: readonly LibraryStatement[], tables: readonly LibraryTable[]): Promise<void>
  subscribe(tables: readonly LibraryTable[], onChange: () => void): () => void
  /** Empties every table, sync_state included. */
  reset(): Promise<void>
}

/** Per-table listener registry shared by both client kinds. */
class Listeners {
  private readonly byTable = new Map<LibraryTable, Set<() => void>>()

  add(tables: readonly LibraryTable[], onChange: () => void): () => void {
    for (const t of tables) {
      let set = this.byTable.get(t)
      if (!set) this.byTable.set(t, (set = new Set()))
      set.add(onChange)
    }
    return () => {
      for (const t of tables) this.byTable.get(t)?.delete(onChange)
    }
  }

  notify(tables: readonly LibraryTable[]): void {
    const fired = new Set<() => void>()
    for (const t of tables) for (const l of this.byTable.get(t) ?? []) fired.add(l)
    for (const l of fired) l()
  }
}

/** A client over an engine in the same thread (tests). Notifies synchronously after each write. */
export const makeInProcessClient = (engine: LibraryEngine): LibraryClient => {
  const listeners = new Listeners()
  return {
    query: async <T,>(sql: string, binds: readonly SqlValue[] = []) => engine.query(sql, binds) as T[],
    write: async (statements, tables) => {
      engine.write(statements)
      listeners.notify(tables)
    },
    subscribe: (tables, onChange) => listeners.add(tables, onChange),
    reset: async () => {
      engine.rebuild()
      listeners.notify(LIBRARY_TABLES)
    },
  }
}

/**
 * The browser client: SQL runs in `library.worker.ts` (wa-sqlite on OPFS).
 * Writes from other tabs arrive on the BroadcastChannel.
 */
export const createLibraryClient = (): LibraryClient => {
  const worker = new Worker(new URL('./library.worker.ts', import.meta.url), { type: 'module' })
  const listeners = new Listeners()
  const pending = new Map<number, { resolve: (rows: LibraryRow[]) => void; reject: (e: Error) => void }>()
  let nextId = 1

  worker.addEventListener('message', (event: MessageEvent<LibraryResponse | LibraryChanged>) => {
    const msg = event.data
    if ('type' in msg) {
      listeners.notify(msg.tables)
      return
    }
    const entry = pending.get(msg.id)
    if (!entry) return
    pending.delete(msg.id)
    if (msg.ok) entry.resolve(msg.rows)
    else entry.reject(new Error(msg.error))
  })
  const channel = new BroadcastChannel(LIBRARY_CHANNEL)
  channel.addEventListener('message', (event: MessageEvent<LibraryChanged>) => listeners.notify(event.data.tables))

  // Distributive Omit keeps each request variant's own fields.
  type RequestBody = LibraryRequest extends infer R ? (R extends LibraryRequest ? Omit<R, 'id'> : never) : never
  const send = (request: RequestBody): Promise<LibraryRow[]> =>
    // Executor form: the tsconfig lib target predates Promise.withResolvers.
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      worker.postMessage({ ...request, id })
    })

  return {
    query: async <T,>(sql: string, binds: readonly SqlValue[] = []) => (await send({ op: 'query', sql, binds })) as T[],
    write: async (statements, tables) => {
      await send({ op: 'write', statements, tables })
    },
    subscribe: (tables, onChange) => listeners.add(tables, onChange),
    reset: async () => {
      await send({ op: 'reset' })
    },
  }
}
