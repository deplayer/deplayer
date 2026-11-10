import { create } from 'zustand'

/**
 * Position of the playing track, updated on every player progress tick.
 *
 * Kept outside PlayerControls' state so a tick re-renders only the components
 * that show the position (progress bar, elapsed time) instead of the whole
 * player bar (ReactPlayer, cover, controls).
 */
interface PlaybackProgressState {
  playedSeconds: number
  loadedSeconds: number
  setProgress: (playedSeconds: number, loadedSeconds: number) => void
  setPlayed: (playedSeconds: number) => void
}

export const usePlaybackProgress = create<PlaybackProgressState>((set) => ({
  playedSeconds: 0,
  loadedSeconds: 0,
  setProgress: (playedSeconds, loadedSeconds) => set({ playedSeconds, loadedSeconds }),
  setPlayed: (playedSeconds) => set({ playedSeconds }),
}))
