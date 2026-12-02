import { useEffect, useState } from 'react'
import CurvedMovieCarousel from '../home/CurvedMovieCarousel.jsx'
import GlassMovieCard from '../home/GlassMovieCard.jsx'
import { formatReleaseDate } from '../../lib/releaseDates.js'
import { fetchUpcoming } from '../../lib/upcoming.js'
import BookmarkButton from './BookmarkButton.jsx'
import './upcoming.css'

// "Upcoming Releases" on Home: one curved glass row of movies that aren't out
// yet (TMDb, through /api/movies/upcoming), each with its real release date
// and a bookmark in the top-right corner. The card opens the usual details.
// Loading shows skeletons; a failure shows a retry; no upcoming movies shows
// a short note.
export default function UpcomingRail({ signedIn, onOpen, onSignIn }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null) // { attempt, movies, error }
  const loaded = result?.attempt === attempt ? result : null

  useEffect(() => {
    let current = true
    fetchUpcoming().then(
      (movies) => current && setResult({ attempt, movies, error: null }),
      (error) => current && setResult({ attempt, movies: [], error: error.message }),
    )
    return () => {
      current = false
    }
  }, [attempt])

  return (
    <CurvedMovieCarousel
      title="Upcoming Releases"
      icon="calendar"
      status={!loaded ? 'loading' : loaded.error ? 'error' : undefined}
      error={loaded?.error}
      onRetry={() => setAttempt((n) => n + 1)}
      empty={loaded && !loaded.error && loaded.movies.length === 0 ? 'No upcoming releases to show right now. Check back soon.' : null}
    >
      {loaded?.movies.map((movie) => {
        const date = formatReleaseDate(movie.release_date)
        return (
          <GlassMovieCard
            key={movie.id}
            movie={movie}
            onOpen={onOpen}
            caption={date}
            label={`${movie.title}, releases ${date}`}
            action={<BookmarkButton movie={movie} signedIn={signedIn} onSignIn={onSignIn} className="up-bm--card" showTooltip={false} />}
          />
        )
      })}
    </CurvedMovieCarousel>
  )
}
