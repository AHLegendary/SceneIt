import { useMemo } from 'react'
import Poster from '../../components/Poster.jsx'
import { posterUrl } from '../../lib/localStore.js'
import { formatReleaseDate, isUpcoming } from '../../lib/releaseDates.js'
import { retryMyWatchlist, useMyWatchlist } from '../../lib/useWatchlist.js'
import BookmarkButton from './BookmarkButton.jsx'
import { CalendarIcon } from './BookmarkIcon.jsx'
import './upcoming.css'

// "Upcoming" on My List: the movies you've bookmarked that aren't out yet,
// soonest first, each with its release date and its bookmark (press it to
// remove the movie). Bookmarks are watchlist entries, so a movie that comes
// out moves on to your watchlist as a normal entry instead of disappearing.
export default function UpcomingSection({ onOpen }) {
  const { status, movies } = useMyWatchlist()
  const upcoming = useMemo(
    () => movies.filter((m) => isUpcoming(m)).sort((a, b) => a.release_date.localeCompare(b.release_date) || a.title.localeCompare(b.title)),
    [movies],
  )

  let body
  if (status === 'loading' || status === 'idle') {
    body = <p className="up-mylist__note" role="status">Loading your bookmarks…</p>
  } else if (status === 'error') {
    body = (
      <div className="notice notice--error" role="alert">
        <span>Couldn't load your bookmarks. Check your connection and try again.</span>
        <button type="button" className="row__btn" onClick={retryMyWatchlist}>Try again</button>
      </div>
    )
  } else if (upcoming.length === 0) {
    body = (
      <p className="up-mylist__note">
        Nothing saved yet. Bookmark a movie under Upcoming Releases on Home and its release date shows up here.
      </p>
    )
  } else {
    body = (
      <ul className="up-mylist__list">
        {upcoming.map((movie) => (
          <li key={movie.id} className="up-mylist__item">
            <button type="button" className="up-mylist__open" onClick={() => onOpen(movie.id)} aria-label={`${movie.title}, releases ${formatReleaseDate(movie.release_date)}`}>
              <Poster title={movie.title} src={posterUrl(movie, 'w154')} size="sm" />
              <span className="up-mylist__info">
                <span className="up-mylist__title">{movie.title}</span>
                <span className="up-mylist__date">
                  <CalendarIcon size={15} />
                  {formatReleaseDate(movie.release_date)}
                </span>
              </span>
            </button>
            <BookmarkButton movie={movie} signedIn className="up-bm--list" />
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section className="up-mylist" aria-labelledby="up-mylist-title">
      <header className="up-mylist__head">
        <h2 className="up-mylist__heading" id="up-mylist-title">
          <CalendarIcon size={22} />
          Upcoming
          {upcoming.length > 0 && <span className="up-mylist__count">{upcoming.length}</span>}
        </h2>
        <a className="up-mylist__link" href="#/watchlist">Your watchlist</a>
      </header>
      {body}
    </section>
  )
}
