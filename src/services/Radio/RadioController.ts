/**
 * Keeps the Radio going (CONTEXT.md, Radio and Autoplay): starts a Radio
 * from a seed, tops it up when few radio tracks remain, and starts one by
 * Autoplay when the last queued track begins. Driven by the radio saga.
 */

import * as types from '../../constants/ActionTypes'
import type { LiveStore } from '../../stores/livestore/accessor'
import type { LibraryClient } from '../../stores/library/client'
import { getLibrary } from '../../stores/library/instance'
import { readMedia } from '../../stores/library/reads'
import { readPlayCounts } from '../../stores/livestore/hooks/usePlayCounts'
import { rawToMediaRow } from '../../stores/livestore/transformMedia'
import {
  extendRadioAction,
  parseIds,
  readQueue,
  startRadioAction,
  upcomingRadioCount,
  type QueueState,
  type RadioSeed,
} from '../../stores/livestore/queue'
import type { SettingsShape } from '../settings/shape'
import type { MediaRow } from '../../types/media'
import { fetchRadioBatch, type RadioDeps } from './RadioService'
import { pruneOutsideTracks, supersedeOutsideTracks } from './outsideTracks'

/** Radio tracks fetched per batch, and the top-up threshold. */
export const RADIO_BATCH = 10
export const RADIO_REFILL_AT = 3

export interface RadioControllerOptions {
  getStore(): LiveStore | null
  getSettings(): Promise<SettingsShape>
  makeDeps(store: LiveStore, settings: SettingsShape): RadioDeps
  dispatch(action: { type: string; [key: string]: unknown }): void
  /** Show a translated message (i18n key). */
  notify(key: string): void
  isPlaying(): boolean
  /** Library cache client; defaults to the app instance. */
  getLibrary?(): LibraryClient
}

/** Autoplay is on unless explicitly switched off. */
export const autoplayEnabled = (settings: SettingsShape): boolean =>
  settings.app.autoplay?.enabled !== false

const playingPosition = (queue: QueueState, ids: readonly string[]): number => {
  const at = queue.currentTrackId ? ids.indexOf(queue.currentTrackId) : -1
  return at >= 0 ? at : (queue.currentPlaying ?? 0)
}

export class RadioController {
  private busy = false
  private resumePending = false
  private pruned = false
  constructor(private readonly opts: RadioControllerOptions) {}

  private library(): LibraryClient {
    return this.opts.getLibrary?.() ?? getLibrary()
  }

  /** Replace the queue with a Radio built from `seed` and play its first track. */
  async start(seed: RadioSeed): Promise<void> {
    try {
      await this.startRadio(seed)
    } catch (error) {
      console.warn('[radio] Could not start the radio:', error instanceof Error ? error.message : error)
      this.opts.notify('notifications.radio.empty')
    }
  }

  private async startRadio(seed: RadioSeed): Promise<void> {
    const store = this.opts.getStore()
    if (!store) return
    const anchor = await this.resolveAnchor(store, seed)
    if (!anchor) return
    const before = await readQueue(store)
    const settings = await this.opts.getSettings()
    const batch = await fetchRadioBatch(this.opts.makeDeps(store, settings), anchor, new Set(), RADIO_BATCH)
    await startRadioAction(store, seed, [anchor.id, ...batch])
    // The replaced queue's Outside tracks are no longer referenced.
    await pruneOutsideTracks(store, this.library())
    if (batch.length === 0) this.opts.notify('notifications.radio.empty')
    // Starting a radio from the track already playing keeps it playing.
    const alreadyPlaying = this.opts.isPlaying() && before?.currentTrackId === anchor.id
    if (!alreadyPlaying) this.opts.dispatch({ type: types.PLAY_SONG, songId: anchor.id })
  }

  /** A track began: top up the Radio, or start one by Autoplay at the last track. */
  onTrackStarted(): Promise<void> {
    return this.maintain(false)
  }

  /**
   * Playback went idle. Only running off the end of the queue extends and
   * resumes; a user Stop or a dead stream must not restart music.
   */
  onIdle(reason?: string): Promise<void> {
    if (reason !== 'end-of-queue') return Promise.resolve()
    return this.maintain(true)
  }

  private async maintain(resume: boolean): Promise<void> {
    if (this.busy) {
      // A batch is already loading; play it as soon as it lands.
      if (resume) this.resumePending = true
      return
    }
    this.busy = true
    this.resumePending = resume
    try {
      await this.extendIfNeeded()
    } catch (error) {
      console.warn('[radio] Could not extend the queue:', error)
    } finally {
      this.busy = false
      this.resumePending = false
    }
  }

  private async extendIfNeeded(): Promise<void> {
    const store = this.opts.getStore()
    if (!store) return
    // Library copies of acquired Outside tracks arrive with background
    // sync; settle them at each track change (a few indexed rows).
    await supersedeOutsideTracks(store, this.library())
    if (!this.pruned) {
      // Once per session: drop Outside tracks orphaned since last time.
      this.pruned = true
      await pruneOutsideTracks(store, this.library())
    }
    const queue = await readQueue(store)
    if (!queue || queue.repeat) return
    const ids = parseIds(queue.trackIds)
    if (ids.length === 0) return
    const position = playingPosition(queue, ids)
    const settings = await this.opts.getSettings()

    let seed: RadioSeed
    let anchorId: string
    if (queue.radio) {
      if (upcomingRadioCount(queue) > RADIO_REFILL_AT) return
      seed = queue.radio.seed
      // Drift with the listening: the latest radio track played anchors the next batch.
      const radioIds = new Set(queue.radio.trackIds)
      const playedRadio = ids.slice(0, position + 1).filter((id) => radioIds.has(id))
      const latest = playedRadio[playedRadio.length - 1] ?? queue.radio.trackIds[0]
      if (!latest) return
      anchorId = latest
    } else {
      if (!autoplayEnabled(settings) || position < ids.length - 1) return
      const playing = ids[position]
      if (!playing) return
      anchorId = playing
      const media = await readMedia(this.library(), anchorId)
      seed = { kind: 'track', id: anchorId, label: media?.title ?? anchorId }
    }
    const anchor = await readMedia(this.library(), anchorId)
    if (!anchor) return

    const exclude = new Set([...ids, ...(queue.radio?.trackIds ?? [])])
    const batch = await fetchRadioBatch(this.opts.makeDeps(store, settings), anchor, exclude, RADIO_BATCH)
    if (batch.length === 0) {
      if (this.resumePending) this.opts.notify('notifications.radio.empty')
      return
    }

    // The user may have replaced the queue while the batch loaded.
    const now = await readQueue(store)
    const stillSameQueue = queue.radio
      ? now?.radio?.seed.id === seed.id && now.radio.seed.kind === seed.kind
      : !now?.radio && now !== null && parseIds(now.trackIds).length === ids.length && now.currentTrackId === queue.currentTrackId
    if (!stillSameQueue) return

    const added = await extendRadioAction(store, seed, batch)
    if (added && this.resumePending) this.opts.dispatch({ type: types.PLAY_NEXT })
  }

  /** The track a seed starts from: the track itself, an artist's most played, an album's first. */
  private async resolveAnchor(store: LiveStore, seed: RadioSeed): Promise<MediaRow | null> {
    const lib = this.library()
    if (seed.kind === 'track') return readMedia(lib, seed.id)
    if (seed.kind === 'album') {
      const [row] = await lib.query('SELECT * FROM media WHERE outside = 0 AND albumId = ? ORDER BY discNumber, track, title LIMIT 1', [seed.id])
      return rawToMediaRow(row)
    }
    const rows = (await lib.query('SELECT * FROM media WHERE outside = 0 AND artistId = ?', [seed.id])).flatMap((r) => rawToMediaRow(r) ?? [])
    if (rows.length === 0) return null
    // Most played by playback_history; ties broken at random.
    const counts = readPlayCounts(store)
    const top = Math.max(...rows.map((r) => counts.get(r.id) ?? 0))
    const best = rows.filter((r) => (counts.get(r.id) ?? 0) === top)
    return best[Math.floor(Math.random() * best.length)] ?? null
  }
}
