import type { MediaRow } from '../../types/media'
import { mediaFromCells } from '../livestore/transformMedia'
import type { LibraryClient } from './client'
import { mediaCellsRow, queryRows } from './rows'

/** One media row by id (outside tracks included); null when absent. */
export async function readMedia(lib: LibraryClient, id: string): Promise<MediaRow | null> {
  const [cells] = await queryRows(lib, mediaCellsRow, 'SELECT * FROM media WHERE id = ? LIMIT 1', [id])
  return cells ? mediaFromCells(cells) : null
}

/** Media rows for a query over `media` (`SELECT * FROM media ...`). */
export async function readMediaRows(lib: LibraryClient, sql: string, binds: readonly (string | number)[]): Promise<MediaRow[]> {
  return (await queryRows(lib, mediaCellsRow, sql, binds)).map(mediaFromCells)
}
