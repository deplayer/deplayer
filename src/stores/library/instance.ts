import { createLibraryClient, type LibraryClient } from './client'

let instance: LibraryClient | null = null

/**
 * The app's Library cache client, for code outside React (sagas, services).
 * Created on first use; tests install their own with `setLibrary`.
 */
export const getLibrary = (): LibraryClient => (instance ??= createLibraryClient())

export const setLibrary = (client: LibraryClient | null): void => {
  instance = client
}
