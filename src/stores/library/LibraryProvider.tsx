import { useMemo, type ReactNode } from 'react'
import type { LibraryClient } from './client'
import { LibraryContext } from './context'
import { getLibrary } from './instance'

/** Provides the Library cache client; defaults to the app instance. */
export const LibraryProvider = ({ client, children }: { client?: LibraryClient; children: ReactNode }) => {
  const value = useMemo(() => client ?? getLibrary(), [client])
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
}
