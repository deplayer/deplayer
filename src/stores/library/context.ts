import { createContext } from 'react'
import type { LibraryClient } from './client'

export const LibraryContext = createContext<LibraryClient | null>(null)
