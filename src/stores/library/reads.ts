import type { MediaRow } from '../../types/media'
import { rawToMediaRow } from '../livestore/transformMedia'
import type { LibraryClient } from './client'

/** One media row by id (outside tracks included); null when absent. */
export async function readMedia(lib: LibraryClient, id: string): Promise<MediaRow | null> {
  const [raw] = await lib.query('SELECT * FROM media WHERE id = ? LIMIT 1', [id])
  return rawToMediaRow(raw)
}
