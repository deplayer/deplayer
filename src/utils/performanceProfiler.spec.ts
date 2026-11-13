import { describe, it, expect, vi } from 'vitest'
import { profiler } from './performanceProfiler'

describe('performanceProfiler', () => {
  it('report() starts a fresh timeline, so repeated reports do not grow', () => {
    profiler.enable()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'group').mockImplementation(() => {})
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {})
    profiler.mark('a')
    profiler.report()
    const first = log.mock.calls.length
    log.mockClear()
    profiler.mark('b')
    profiler.report()
    expect(log.mock.calls.length).toBe(first)
  })
})
