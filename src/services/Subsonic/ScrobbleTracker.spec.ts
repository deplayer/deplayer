import { describe, it, expect, vi } from 'vitest'
import { ScrobbleTracker } from './ScrobbleTracker'
import { createTestMedia } from '../../test-utils/factories'

const track = (seconds: number) => createTestMedia({ id: `t${seconds}`, duration: seconds * 1000 })

describe('ScrobbleTracker', () => {
  it('reports now-playing when a track starts', () => {
    const send = vi.fn()
    new ScrobbleTracker(send).start(track(200))
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 't200' }), false)
  })

  it('submits a 200 s track once half of it has played', () => {
    const send = vi.fn()
    const tracker = new ScrobbleTracker(send)
    tracker.start(track(200))
    tracker.progress(99)
    expect(send).toHaveBeenCalledTimes(1)
    tracker.progress(100)
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't200' }), true)
  })

  it('submits a 600 s track at 4 minutes', () => {
    const send = vi.fn()
    const tracker = new ScrobbleTracker(send)
    tracker.start(track(600))
    tracker.progress(239)
    expect(send).toHaveBeenCalledTimes(1)
    tracker.progress(240)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('submits only once per play', () => {
    const send = vi.fn()
    const tracker = new ScrobbleTracker(send)
    tracker.start(track(200))
    tracker.progress(150)
    tracker.progress(190)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('ignores progress before any track started', () => {
    const send = vi.fn()
    new ScrobbleTracker(send).progress(500)
    expect(send).not.toHaveBeenCalled()
  })
})
