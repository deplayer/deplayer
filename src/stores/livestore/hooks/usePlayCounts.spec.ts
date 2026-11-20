import { describe, it, expect, vi } from 'vitest'
import { makeTestStore } from '../../../test-utils/liveStore'
import { events } from '../schema'
import { readPlayCounts, withPlayCounts } from './usePlayCounts'
import type { MediaRow } from '../../../types/media'

describe('play counts', () => {
  it('readPlayCounts counts playback_history rows per media id', async () => {
    const store = await makeTestStore()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      for (const [id, at] of [['a', 1], ['b', 2], ['a', 3]] as const) {
        vi.setSystemTime(at)
        store.commit(events.mediaPlayed({ id }))
      }
    } finally {
      vi.useRealTimers()
    }
    expect(Object.fromEntries(readPlayCounts(store))).toEqual({ a: 2, b: 1 })
    await store.shutdownPromise()
  })

  it('withPlayCounts keeps rows whose count is unchanged', () => {
    const row = { id: 'a', playCount: 0 } as MediaRow
    const counted = { id: 'b', playCount: 0 } as MediaRow
    const [same, updated] = withPlayCounts([row, counted], new Map([['b', 3]]))
    expect(same).toBe(row)
    expect(updated?.playCount).toBe(3)
  })
})
