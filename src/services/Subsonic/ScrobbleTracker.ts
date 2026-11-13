import type { MediaRow } from '../../types/media'

/** Last.fm rule: a play counts once half the track, or 4 minutes, has played. */
const MAX_SUBMIT_SECONDS = 240

type Send = (media: MediaRow, submission: boolean) => void

/**
 * Tracks the playing track and reports it twice to its Provider: as now
 * playing when it starts, and as played once it counts as played.
 */
export class ScrobbleTracker {
  private current: MediaRow | null = null
  private submitAt = Infinity
  private submitted = false

  constructor(private readonly send: Send) {}

  start(media: MediaRow): void {
    this.current = media
    this.submitted = false
    const seconds = (media.duration || 0) / 1000
    this.submitAt = seconds > 0 ? Math.min(seconds / 2, MAX_SUBMIT_SECONDS) : MAX_SUBMIT_SECONDS
    this.send(media, false)
  }

  progress(playedSeconds: number): void {
    if (!this.current || this.submitted || playedSeconds < this.submitAt) return
    this.submitted = true
    this.send(this.current, true)
  }
}
