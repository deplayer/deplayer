import { createElement, type ReactNode } from 'react'
import SQLiteESMFactory from '@livestore/wa-sqlite/dist/wa-sqlite.node.mjs'
import * as SQLite from '@livestore/wa-sqlite'
import { LibraryEngine, type LibraryEngineOptions } from '../stores/library/engine'
import { makeInProcessClient, type LibraryClient } from '../stores/library/client'
import { LibraryProvider } from '../stores/library/LibraryProvider'
import { applySyncPage } from '../stores/library/writer'
import type { NormalizedMedia } from '../utils/normalizeMedia'
import type { Stream } from '../types/media'

let sqlitePromise: Promise<ReturnType<typeof SQLite.Factory>> | null = null

/**
 * A real in-memory Library cache (node wa-sqlite build) behind the same
 * LibraryClient interface the app uses. Subscribers fire synchronously
 * after each write.
 */
export const makeTestLibrary = async (options: LibraryEngineOptions = {}): Promise<LibraryClient> => {
  sqlitePromise ??= SQLiteESMFactory().then((module: unknown) => SQLite.Factory(module))
  const sqlite3 = await sqlitePromise
  const db = await sqlite3.open_v2(':memory:')
  const engine = new LibraryEngine(sqlite3, db)
  engine.prepare(options)
  return makeInProcessClient(engine)
}

/** renderHook/render wrapper providing `lib` as the Library cache. */
export const libraryWrapper = (lib: LibraryClient) =>
  function LibraryWrapper({ children }: { children: ReactNode }) {
    return createElement(LibraryProvider, { client: lib, children })
  }

/** Compact test track: ids and names are explicit so assertions can name them. */
export interface TestTrack {
  id: string
  title: string
  artist?: { id: string; name: string }
  album?: { id: string; name: string; artistId?: string }
  genres?: string[]
  stream?: Record<string, Stream>
  type?: 'audio' | 'video'
  duration?: number
  track?: number
  outside?: boolean
}

export const toNormalized = (t: TestTrack): NormalizedMedia => {
  const artist = t.artist ?? { id: 'a1', name: 'Artist' }
  const album = t.album ?? { id: 'al1', name: 'Album' }
  return {
    media: {
      id: t.id,
      title: t.title,
      artistId: artist.id,
      albumId: album.id,
      artistName: artist.name,
      albumName: album.name,
      type: t.type ?? 'audio',
      duration: t.duration ?? 0,
      playCount: 0,
      track: t.track ?? null,
      discNumber: null,
      stream: t.stream ?? {},
      cover: null,
      genres: t.genres ?? [],
      externalId: null,
      shareUrl: null,
      filePath: null,
      outside: t.outside === true,
    },
    artist,
    album: { id: album.id, name: album.name, artistId: album.artistId ?? artist.id, thumbnailUrl: null, year: null },
  } as NormalizedMedia
}

/** Store tracks the way Provider sync does. */
export const storeLibraryMedia = (lib: LibraryClient, tracks: readonly TestTrack[]) => applySyncPage(lib, tracks.map(toNormalized))
