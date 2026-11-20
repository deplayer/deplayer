import { I18n } from 'react-redux-i18n'
import { toast } from 'react-toastify'
import type { LibraryClient } from '../../stores/library/client'
import { getLibrary } from '../../stores/library/instance'
import { readMedia } from '../../stores/library/reads'
import { starTrack } from './subsonicApi'

/**
 * Mirror a heart change to the track's Subsonic Provider (CONTEXT.md). The
 * local favorite is already committed; this only tells the server. A failed
 * request on an Outside track is a lost download request, so the user is told.
 */
export async function mirrorHeart(mediaId: string, starred: boolean, library: LibraryClient = getLibrary()): Promise<void> {
  const media = await readMedia(library, mediaId)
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
