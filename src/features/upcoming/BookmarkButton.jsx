import { useEffect, useState } from 'react'
import { useMyWatchlist } from '../../lib/useWatchlist.js'
import { setBookmark } from '../../lib/watchlist.js'
import BookmarkIcon from './BookmarkIcon.jsx'

// The compact bookmark on upcoming movies (Home rail, Popular Upcoming, My
// List). Outline = not saved, filled cyan = saved. It is its own button,
// never inside another one, so pressing it doesn't open the movie.
//
// Saving is a watchlist entry (setBookmark): it flips at once and flips back
// if the save fails, with the reason shown for a few seconds. Every bookmark
// for the same movie, and the details panel's watchlist button, follow along.
// Signed out, it calls onSignIn(movie) (the app's usual login prompt).
export default function BookmarkButton({ movie, signedIn, onSignIn, className = '', size = 18, showTooltip = true }) {
  const { status, movies } = useMyWatchlist()
  const saved = signedIn && movies.some((m) => m.id === movie.id)
  const [error, setError] = useState(null)
  const label = `Bookmark ${movie.title}`
  const tip = !signedIn ? 'Log in to bookmark' : saved ? 'Bookmarked · on your watchlist' : 'Bookmark'

  useEffect(() => {
    if (!error) return undefined
    const timer = setTimeout(() => setError(null), 4000)
    return () => clearTimeout(timer)
  }, [error])

  function press(e) {
    e.preventDefault()
    e.stopPropagation()
    if (!signedIn) {
      onSignIn?.(movie)
      return
    }
    setError(null)
    setBookmark(movie, !saved).catch((err) => setError(err.message))
  }

  return (
    <span className={`up-bm${saved ? ' is-saved' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="up-bm__btn"
        onClick={press}
        aria-label={label}
        aria-pressed={saved}
        disabled={signedIn && status === 'loading'}
      >
        <BookmarkIcon filled={saved} size={size} />
      </button>
      {showTooltip && <span className="up-bm__tip" aria-hidden="true">{tip}</span>}
      {error && <span className="up-bm__error" role="alert">{error}</span>}
    </span>
  )
}
