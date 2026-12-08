import { useEffect, useState } from 'react'
import ArrowScroller from './ArrowScroller.jsx'
import Icon from './Icon.jsx'
import Poster from './Poster.jsx'
import { posterUrl } from '../lib/localStore.js'
import { cancelScrollRestore } from '../lib/navMemory.js'
import { userHref } from '../lib/route.js'

// A profile's "Watched with friends" row: posters of the movies this person
// watched with friends, each with who they watched it with. A tag shows up on
// both people's profiles (the one who tagged and the one who was tagged), so
// the row has both kinds. Newest tag first, one poster per movie.
//
//   status        'loading' | 'ready' | 'error' (from useWatchedWithFriends)
//   items         [{ movie, friends: [{ id, username }] }]
//   viewerId      the signed-in user's id; they show up as "you"
//   onRetry       for the error state
//   onOpen        opens a movie's details (movie id)
//   highlight     a TMDb id to scroll to and flash (a watched-with
//                 notification links here when the movie has no review)
//   headingIcon   optional node shown before the heading
export default function WatchedWithFriends({ status, items, viewerId = null, onRetry, onOpen, highlight = null, headingIcon }) {
  // The movie that has already been flashed, so it only happens once per link.
  const [flashed, setFlashed] = useState(null)

  // Opened from a notification: once the row is on the page, scroll to that
  // movie and flash it for a moment. A deliberate scroll, so it cancels any
  // saved-position restore first (same as a comment link on a review page).
  // If the movie isn't in the row (the tag was removed since), the profile
  // just shows normally.
  useEffect(() => {
    if (!highlight || status !== 'ready') return undefined
    const element = document.getElementById(`watched-with-${highlight}`)
    if (!element) return undefined
    cancelScrollRestore()
    element.scrollIntoView({ block: 'center', inline: 'center' })
    const timer = setTimeout(() => setFlashed(highlight), 2000)
    return () => clearTimeout(timer)
  }, [highlight, status])
  const flashing = highlight && status === 'ready' && flashed !== highlight ? highlight : null

  let body
  if (status === 'error') {
    body = (
      <div className="profile__alert" role="alert">
        Couldn't load these movies.{' '}
        <button type="button" className="profile__link" onClick={onRetry}>Try again</button>
      </div>
    )
  } else if (status !== 'ready') {
    body = <p className="uprofile__muted">Loading…</p>
  } else if (items.length === 0) {
    body = <p className="uprofile__muted">No movies watched with friends yet. Tag friends when you rank a movie.</p>
  } else {
    body = (
      <ArrowScroller label="watched with friends" className="wlist wlist--row">
        {items.map(({ movie, friends }) => (
          <div
            key={movie.id}
            id={`watched-with-${movie.tmdb_id}`}
            className={`wlist__item wwith__item${flashing === movie.tmdb_id ? ' is-flash' : ''}`}
            role="group"
            aria-label={movie.title}
            aria-current={flashing === movie.tmdb_id ? 'true' : undefined}
          >
            <button type="button" className="wlist__open" onClick={() => onOpen(movie.id)} aria-label={`Open ${movie.title}`}>
              <Poster previewId={movie.tmdb_id} title={movie.title} src={posterUrl(movie, 'w342')} size="md" />
              <span className="wlist__title">{movie.title}</span>
            </button>
            <p className="wwith__who">
              with{' '}
              {friends.map((friend, i) => (
                <span key={friend.id}>
                  {i > 0 && (i === friends.length - 1 ? ' and ' : ', ')}
                  {friend.id === viewerId ? (
                    <a className="wwith__name" href="#/profile">you</a>
                  ) : (
                    <a className="wwith__name" href={userHref(friend.username)}>{friend.username}</a>
                  )}
                </span>
              ))}
            </p>
          </div>
        ))}
      </ArrowScroller>
    )
  }

  return (
    <section className="watchlist wwith" aria-label="Watched with friends">
      <div className="recent__head">
        <h2 className="recs__title">{headingIcon ?? <Icon name="users" size={20} />} Watched with friends</h2>
      </div>
      {body}
    </section>
  )
}
