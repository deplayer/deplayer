import type { LibraryEngine, LibraryRow, LibraryStatement, SqlValue } from './engine'
import { LIBRARY_CHANNEL, LIBRARY_FILE, type LibraryChanged, type LibraryRequest, type LibraryResponse } from './protocol'
import { LIBRARY_TABLES, type LibraryTable } from './schema'

export type { LibraryStatement, SqlValue, LibraryRow } from './engine'
export type { LibraryTable } from './schema'

/** Async access to the Library cache (CONTEXT.md). Binds are positional. */
export interface LibraryClient {
  /** Raw rows; decode them with a RowDecoder (`queryRows`, `useLibraryQuery`) before trusting their shape. */
  query(sql: string, binds?: readonly SqlValue[]): Promise<LibraryRow[]>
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
    query: async (sql: string, binds: readonly SqlValue[] = []) => engine.query(sql, binds),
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

const MAX_RECOVERIES = 3

/**
 * The browser client: SQL runs in `library.worker.ts` (wa-sqlite on OPFS).
 * Writes from other tabs arrive on the BroadcastChannel. When the worker
 * reports a damaged file, the client terminates it (releasing its OPFS
 * handles), deletes the file and starts a fresh worker on an empty cache;
 * the next Provider sync refills it.
 */
export const createLibraryClient = (): LibraryClient => {
  const listeners = new Listeners()
  const pending = new Map<number, { resolve: (rows: LibraryRow[]) => void; reject: (e: Error) => void }>()
  let nextId = 1
  let recovering: Promise<void> | null = null

  const spawn = () => {
    const w = new Worker(new URL('./library.worker.ts', import.meta.url), { type: 'module' })
    w.addEventListener('message', (event: MessageEvent<LibraryResponse | LibraryChanged>) => {
      const msg = event.data
      if ('type' in msg) {
        listeners.notify(msg.tables)
        return
      }
      const entry = pending.get(msg.id)
      if (!entry) return
      pending.delete(msg.id)
      if (msg.ok) entry.resolve(msg.rows)
      else {
        entry.reject(new Error(msg.error))
        if (msg.damaged) void recover()
      }
    })
    return w
  }
  let worker = spawn()

  let recoveries = 0
  const recover = () => {
    // Cap per session: a file that cannot be deleted must not respawn forever.
    if (recovering || recoveries >= MAX_RECOVERIES) return recovering
    recoveries++
    recovering = (async () => {
      worker.terminate()
      for (const entry of pending.values()) entry.reject(new Error('Library cache was damaged and is being rebuilt'))
      pending.clear()
      const root = await navigator.storage.getDirectory()
      for (const name of [LIBRARY_FILE, `${LIBRARY_FILE}-journal`]) {
        // Handles are released asynchronously after terminate(); retry briefly.
        for (let attempt = 0; ; attempt++) {
          try {
            await root.removeEntry(name)
            break
          } catch (error) {
            if ((error as DOMException)?.name === 'NotFoundError') break
            if (attempt >= 9) {
              console.error(`Library cache: could not delete ${name}`, error)
              break
            }
            await new Promise((resolve) => setTimeout(resolve, 200))
          }
        }
      }
      worker = spawn()
      listeners.notify(LIBRARY_TABLES)
    })().finally(() => {
      recovering = null
    })
    return recovering
  }

  const channel = new BroadcastChannel(LIBRARY_CHANNEL)
  channel.addEventListener('message', (event: MessageEvent<LibraryChanged>) => listeners.notify(event.data.tables))

  // Distributive Omit keeps each request variant's own fields.
  type RequestBody = LibraryRequest extends infer R ? (R extends LibraryRequest ? Omit<R, 'id'> : never) : never
  const send = async (request: RequestBody): Promise<LibraryRow[]> => {
    if (recovering) await recovering
    // Executor form: the tsconfig lib target predates Promise.withResolvers.
    return new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      worker.postMessage({ ...request, id })
    })
  }

  return {
    query: (sql: string, binds: readonly SqlValue[] = []) => send({ op: 'query', sql, binds }),
    write: async (statements, tables) => {
      await send({ op: 'write', statements, tables })
    },
    subscribe: (tables, onChange) => listeners.add(tables, onChange),
    reset: async () => {
      await send({ op: 'reset' })
    },
  }
}
