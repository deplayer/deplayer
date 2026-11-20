/**
 * Provider sync writes the Library cache from one tab at a time: other tabs
 * see its rows through change notifications instead of walking the library
 * again. Uses the Web Lock `deplayer-library-sync`; without the Locks API
 * (tests, old browsers) the sync just runs.
 */
export const LIBRARY_SYNC_LOCK = 'deplayer-library-sync'

type LockManagerLike = {
  request<T>(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => Promise<T>): Promise<T>
}

export async function withLibrarySyncLock<T>(
  run: () => Promise<T>,
  locks: LockManagerLike | undefined = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks,
): Promise<T | 'skipped'> {
  if (!locks) return run()
  return locks.request(LIBRARY_SYNC_LOCK, { ifAvailable: true }, async (lock) => (lock ? run() : 'skipped'))
}
