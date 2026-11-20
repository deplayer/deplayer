import type { ScanStatus } from '../../providers/IMusicProvider'
import type { LibraryClient } from './client'

/** Persisted resume facts for one provider (library `sync_state` row). */
export interface SyncResume {
  lastSyncTimestamp: string
  lastKnownCount: number
  initialSyncCursor: number
  initialSyncComplete: boolean
  /** Page size that produced initialSyncCursor. 0 = unknown. */
  cursorPageSize: number
}

export interface ResumeDecision {
  /** Delta boundary; null means walk the whole library. */
  since: string | null
  /** Offset to resume from; null means start at the beginning. */
  cursor: number | null
}

export async function readResume(lib: LibraryClient, providerKey: string): Promise<SyncResume | null> {
  const [row] = await lib.query<Record<string, string | number>>(
    'SELECT lastSyncTimestamp, lastKnownCount, initialSyncCursor, initialSyncComplete, cursorPageSize FROM sync_state WHERE id = ?',
    [providerKey],
  )
  if (!row) return null
  return {
    lastSyncTimestamp: String(row.lastSyncTimestamp ?? ''),
    lastKnownCount: Number(row.lastKnownCount ?? 0),
    initialSyncCursor: Number(row.initialSyncCursor ?? 0),
    initialSyncComplete: Number(row.initialSyncComplete) === 1,
    cursorPageSize: Number(row.cursorPageSize ?? 0),
  }
}

/**
 * Where provider `providerKey`'s sync resumes, given the server's scan status
 * and the page size this session streams with. A regression (server DB swap,
 * library wipe, bad timestamps) or a cursor-geometry change restarts.
 */
export async function resumeFor(
  lib: LibraryClient,
  providerKey: string,
  scanStatus: ScanStatus,
  pageSize: number,
): Promise<ResumeDecision> {
  const stored = await readResume(lib, providerKey)
  if (!stored) return { since: null, cursor: null }

  const serverScanMs = scanStatus.lastScan ? new Date(scanStatus.lastScan).getTime() : NaN
  const localScanMs = stored.lastSyncTimestamp ? new Date(stored.lastSyncTimestamp).getTime() : NaN
  const regressed =
    !Number.isFinite(serverScanMs) ||
    !Number.isFinite(localScanMs) ||
    serverScanMs < localScanMs ||
    scanStatus.count < stored.lastKnownCount
  if (regressed) return { since: null, cursor: null }

  // An unfinished walk resumes as a whole-library walk: its cursor is a song
  // offset, and lastSyncTimestamp was already advanced by its first page.
  const since = stored.initialSyncComplete ? stored.lastSyncTimestamp || null : null
  const cursor = stored.initialSyncCursor > 0 && stored.cursorPageSize !== pageSize ? null : stored.initialSyncCursor
  return { since, cursor }
}
