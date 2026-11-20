import type { LiveStore } from '../accessor'
import { mediaEvents } from '../events/media'
import type { NormalizedMedia } from '../../../utils/normalizeMedia'
import type { LibraryClient } from '../../library/client'
import { getLibrary } from '../../library/instance'
import { applySyncPage, clearLibrary, removeMedia } from '../../library/writer'

/**
 * Media actions. Media rows live in the Library cache (CONTEXT.md); only
 * plays (playback_history) are user data in LiveStore.
 */

/** Store media items (new ids added, drifted rows updated, same rules as sync). */
export async function storeMediaAction(items: readonly NormalizedMedia[], lib: LibraryClient = getLibrary()): Promise<void> {
  if (items.length > 0) await applySyncPage(lib, items)
}

/** Remove media rows from the library. */
export async function removeMediaAction(ids: readonly string[], lib: LibraryClient = getLibrary()): Promise<void> {
  await removeMedia(lib, ids)
}

/** Empty the library (and its sync cursors, so the next sync starts over). */
export async function clearCollectionAction(lib: LibraryClient = getLibrary()): Promise<void> {
  await clearLibrary(lib)
}

/** Record a play in playback_history (the source of play counts). */
export async function trackMediaPlayedAction(store: LiveStore, mediaId: string): Promise<void> {
  await store.commit(mediaEvents.mediaPlayed({ id: mediaId }))
}
