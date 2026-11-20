import { describe, it, expect } from 'vitest'
import { withLibrarySyncLock } from './syncLock'

/** In-memory stand-in for navigator.locks with `ifAvailable` semantics. */
const fakeLocks = () => {
  const held = new Set<string>()
  return {
    async request<T>(name: string, _opts: { ifAvailable: true }, cb: (lock: unknown) => Promise<T>): Promise<T> {
      if (held.has(name)) return cb(null)
      held.add(name)
      try {
        return await cb({ name })
      } finally {
        held.delete(name)
      }
    },
  }
}

describe('withLibrarySyncLock', () => {
  it('second syncLibrary call while the lock is held returns skipped', async () => {
    const locks = fakeLocks()
    let release!: () => void
    const first = withLibrarySyncLock(() => new Promise<string>((resolve) => { release = () => resolve('done') }), locks)
    expect(await withLibrarySyncLock(async () => 'ran', locks)).toBe('skipped')
    release()
    expect(await first).toBe('done')
    expect(await withLibrarySyncLock(async () => 'ran', locks)).toBe('ran')
  })

  it('runs directly without the Locks API', async () => {
    expect(await withLibrarySyncLock(async () => 'ran', undefined)).toBe('ran')
  })
})
