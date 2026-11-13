/**
 * Radio actions on the Playback queue (CONTEXT.md, Radio). Radio tracks are
 * ordinary queue items; the head row's `radio` cell remembers the seed and
 * which tracks the Radio placed. Any queue replacement ends the Radio in the
 * QueueUpdated materializer, so a late top-up after the user picked new
 * music is dropped here by checking the Radio is still the one asked for.
 */

import type { LiveStore } from '../accessor'
import { queueEvents } from '../events/queue'
import { readQueue } from './storeReaders'
import { appendToEnd, playAll } from './transitions'
import type { RadioSeed } from './types'

export { upcomingRadioCount } from './transitions'

const sameSeed = (a: RadioSeed, b: RadioSeed) => a.kind === b.kind && a.id === b.id

/** Replace the queue with a new Radio, playing its first track. */
export const startRadioAction = async (store: LiveStore, seed: RadioSeed, trackIds: readonly string[]): Promise<void> => {
  const replace = playAll(trackIds)
  if (!replace) return
  await store.commit(
    queueEvents.queueUpdated(replace),
    queueEvents.radioTracksAdded({ queueId: 'default', seed, trackIds }),
  )
}

/**
 * Append radio tracks at the end of the queue. Starts the Radio with `seed`
 * when none is active (Autoplay); when another Radio is active, does nothing
 * (a stale top-up). Returns whether tracks were added.
 */
export const extendRadioAction = async (store: LiveStore, seed: RadioSeed, trackIds: readonly string[]): Promise<boolean> => {
  if (trackIds.length === 0) return false
  const current = await readQueue(store)
  if (current?.radio && !sameSeed(current.radio.seed, seed)) return false
  const insert = appendToEnd(current, trackIds)
  if (!insert) return false
  await store.commit(
    'position' in insert ? queueEvents.queueTracksInserted(insert) : queueEvents.queueUpdated(insert),
    queueEvents.radioTracksAdded({ queueId: 'default', seed, trackIds }),
  )
  return true
}

/** Stop the Radio; queued tracks stay. */
export const endRadioAction = async (store: LiveStore): Promise<void> => {
  await store.commit(queueEvents.radioEnded({ queueId: 'default' }))
}
