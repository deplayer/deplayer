import { I18n } from 'react-redux-i18n'
import { toast } from 'react-toastify'
import type { LiveStore } from '../../stores/livestore/accessor'
import { tables } from '../../stores/livestore/schema'
import { rawToMediaRow } from '../../stores/livestore/transformMedia'
import { starTrack } from './subsonicApi'

/**
 * Mirror a heart change to the track's Subsonic Provider (CONTEXT.md). The
 * local favorite is already committed; this only tells the server. A failed
 * request on an Outside track is a lost download request, so the user is told.
 */
export async function mirrorHeart(store: LiveStore, mediaId: string, starred: boolean): Promise<void> {
  const raw = store.query(tables.media.select().where('id', '=', mediaId).limit(1))[0]
  const media = rawToMediaRow(raw)
  if (!media) return
  try {
    await starTrack(media, starred)
  } catch (error) {
    if (media.outside && starred) {
      toast.error(I18n.t('notifications.heart.requestFailed', { title: media.title }))
    } else {
      console.warn('[hearts] Could not mirror heart to the server:', error)
    }
  }
}
