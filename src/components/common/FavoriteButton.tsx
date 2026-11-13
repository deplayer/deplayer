import { I18n } from 'react-redux-i18n'
import React from 'react'
import { useAppStore } from '../../stores/livestore/store'
import { toggleFavoriteAction } from '../../stores/livestore/actions'
import { mirrorHeart } from '../../services/Subsonic/hearts'

interface Props {
  songId: string
  isFavorite: boolean
  className?: string
}

/**
 * FavoriteButton - Toggle favorite status for a song
 *
 * PERFORMANCE: holds no LiveStore subscription. Lists read favorites once
 * (useFavoriteIds) and pass `isFavorite` per row; a standalone button reads
 * it with useIsFavorite.
 */
const FavoriteButton: React.FC<Props> = React.memo(({ songId, isFavorite, className = '' }) => {
  const liveStore = useAppStore()

  const toggleFavorite = React.useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation() // Prevent row click
    if (!liveStore) return
    
    try {
      const favorited = toggleFavoriteAction(liveStore, songId)
      await mirrorHeart(liveStore, songId, favorited)
    } catch (error) {
      console.error('Failed to toggle favorite:', error)
    }
  }, [liveStore, songId])

  return (
    <button
      onClick={toggleFavorite}
      className={`p-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
      aria-label={I18n.t(isFavorite ? 'favorites.removeFromFavorites' : 'favorites.addToFavorites')}
      aria-pressed={isFavorite}
    >
      <svg
        className={`w-5 h-5 ${isFavorite ? 'text-error fill-current' : 'text-base-content/50 hover:text-error'}`}
        viewBox="0 0 24 24"
        fill={isFavorite ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
      >
        <path
          d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
        />
      </svg>
    </button>
  )
})

FavoriteButton.displayName = 'FavoriteButton'

export default FavoriteButton