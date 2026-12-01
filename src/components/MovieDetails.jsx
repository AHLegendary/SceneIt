import { useEffect, useId, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import Poster from './Poster.jsx'
import WhereToWatch from './WhereToWatch.jsx'
import { tierRanks } from '../features/ranking/binaryInsertion.js'
import { scoreTiers } from '../features/ranking/scores.js'
import { fetchCommunityStats } from '../lib/leaderboard.js'
import { isCatalogMovie, posterUrl } from '../lib/localStore.js'
import { formatRuntime, formatVotes } from '../lib/movieDetails.js'
import { formatReleaseDate, isUpcoming } from '../lib/releaseDates.js'
import { getMovie as fetchMovie, getRatings } from '../lib/movies.js'
import { useMyTiers } from '../lib/useMyList.js'
import { useMyWatchlist } from '../lib/useWatchlist.js'
import { addToWatchlist, removeFromWatchlist } from '../lib/watchlist.js'
import useFocusTrap from '../lib/useFocusTrap.js'

// Details panel for one movie, as a glass card over its blurred backdrop:
// poster on the left; title, facts, your rank, community rank, outside
// scores, overview and credits on the right; Rank / Rerank at the bottom.
// Catalog movies carry their details already; anything else (live search,
// trending, friends' picks) is filled in from the API the first time it opens.
// A movie that isn't out yet shows its release date instead of a Rank button
// (it can be bookmarked; signed out, onSignIn asks to log in first).
export default function MovieDetails({ movie, signedIn = true, onClose, onRank, onRerank, onSignIn }) {
  const tiers = useMyTiers()
  const watchlist = useMyWatchlist()
  const [watchBusy, setWatchBusy] = useState(false)
  const [watchError, setWatchError] = useState(null)
  const titleId = useId()
  const trapRef = useFocusTrap()
  const closeButton = useRef(null)
  const downOnBackdrop = useRef(false)
  // Bumps when details arrive for a non-catalog movie (the movie object is
  // shared, so it's filled in place and this just triggers a re-render).
  const [, setFilled] = useState(0)
  const [detailsFailed, setDetailsFailed] = useState(false)

  const tierIndex = tiers.findIndex((tier) => tier.some((m) => m.id === movie.id))
  const ranked = tierIndex !== -1
  const count = tiers.reduce((n, tier) => n + tier.length, 0)
  const myRank = ranked ? tierRanks(tiers)[tierIndex] : null
  const myScore = ranked ? scoreTiers(tiers)?.get(movie.id) ?? null : null
  const tied = ranked && tiers[tierIndex].length > 1
  // { id, weekly, monthly } once loaded. If it fails, the line just stays hidden:
  // it's extra info, and the rest of the panel works without it.
  const [communityFor, setCommunityFor] = useState(null)
  const community = communityFor?.id === movie.id ? communityFor : { weekly: null, monthly: null }
  const runtime = formatRuntime(movie.runtime)
  // Outside scores always come from the live lookup (/api/movies/ratings), for catalog
  // movies too, and are kept in live_ratings. (The catalog's own `ratings` are only used
  // to sort by popularity, never shown.) Once the server answers, even with "none", each
  // score shows its value or "Not available"; before that, or if it failed, nothing shows.
  const scoresKnown = 'live_ratings' in movie
  const live = movie.live_ratings ?? null
  const imdb = live?.imdb ?? null
  const rt = live?.rt ?? null
  const facts = [movie.year, runtime, movie.genres?.slice(0, 3).join(', ')].filter(Boolean)
  const needsDetails = !isCatalogMovie(movie) && !('runtime' in movie) && movie.tmdb_id
  const loadingDetails = needsDetails && !detailsFailed
  const needsRatings = !scoresKnown && movie.tmdb_id

  useEffect(() => {
    if (!needsDetails) return undefined
    let current = true
    fetchMovie(movie.tmdb_id).then(
      (full) => {
        if (!current) return
        // Fill the shared movie object so every card that shows it benefits.
        for (const key of ['overview', 'tagline', 'runtime', 'directors', 'cast']) {
          if (full[key] !== undefined) movie[key] = full[key]
        }
        if (!movie.backdrop_path && full.backdrop_path) movie.backdrop_path = full.backdrop_path
        if (!movie.genres?.length && full.genres?.length) movie.genres = full.genres
        if (!movie.release_date && full.release_date) movie.release_date = full.release_date
        if (!('runtime' in movie)) movie.runtime = null
        setFilled((n) => n + 1)
      },
      () => current && setDetailsFailed(true),
    )
    return () => {
      current = false
    }
  }, [movie, needsDetails])

  // Quiet on failure: the scores just stay hidden, and the panel works without them.
  useEffect(() => {
    if (!needsRatings) return undefined
    let current = true
    getRatings(movie.tmdb_id).then(
      ({ ratings, imdb_id: imdbId }) => {
        if (!current) return
        // Fill the shared movie object, like the details above, so other cards benefit.
        movie.live_ratings = ratings
        if (imdbId && !movie.imdb_id) movie.imdb_id = imdbId
        setFilled((n) => n + 1)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [movie, needsRatings])

  useEffect(() => {
    let current = true
    fetchCommunityStats(movie.id).then(
      (stats) => current && setCommunityFor({ id: movie.id, ...stats }),
      () => {},
    )
    return () => {
      current = false
    }
  }, [movie.id, tiers])

  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  const best = community.weekly || community.monthly
  const onWatchlist = watchlist.movies.some((m) => m.id === movie.id)
  const unreleased = !ranked && isUpcoming(movie)
  const releaseText = unreleased ? formatReleaseDate(movie.release_date) : null

  async function toggleWatchlist() {
    setWatchBusy(true)
    setWatchError(null)
    try {
      await (onWatchlist ? removeFromWatchlist(movie) : addToWatchlist(movie))
    } catch (e) {
      setWatchError(e.message)
    } finally {
      setWatchBusy(false)
    }
  }

  return (
    <div
      className="overlay overlay--top overlay--glass"
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose() }}
    >
      <article ref={trapRef} className="glass" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button ref={closeButton} type="button" className="dialog__close glass__close" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} strokeWidth={2.2} />
        </button>

        <div className="glass__poster">
          <Poster title={movie.title} src={posterUrl(movie, 'w500')} size="lg" />
        </div>

        <div className="glass__body">
          <header className="glass__head">
            <h2 className="glass__title" id={titleId}>{movie.title}</h2>
            {facts.length > 0 && <p className="glass__facts">{facts.join(' · ')}</p>}
            {movie.tagline && <p className="glass__tagline">{movie.tagline}</p>}
            {unreleased && (
              <p className="glass__release">
                <Icon name="calendar" size={16} />
                <span>Not out yet · Releases {releaseText}</span>
              </p>
            )}
          </header>

          {/* Signed out: only the outside scores (IMDb, Rotten Tomatoes). Your
              rank and the community rank need an account. */}
          <div className="glass__stats">
            {signedIn && (
              <div className="gstat">
                <span className="gstat__label">Your rank</span>
                {ranked ? (
                  <span className="gstat__value">
                    #{myRank}
                    <small> of {count}{tied ? ' · tied' : ''}</small>
                  </span>
                ) : (
                  <span className="gstat__value gstat__value--muted">Not ranked</span>
                )}
              </div>
            )}
            {ranked && (
              <div className="gstat">
                <span className="gstat__label">Your score</span>
                <span className={`gstat__value${myScore === null ? ' gstat__value--muted' : ''}`}>
                  {myScore === null ? 'At 10 movies' : myScore.toFixed(1)}
                </span>
              </div>
            )}
            {signedIn && best && (
              <div className="gstat">
                <span className="gstat__label">Community</span>
                <span className="gstat__value">
                  {best.score.toFixed(1)}
                  <small> #{best.rank} {community.weekly ? 'this week' : 'this month'}</small>
                </span>
              </div>
            )}
            {scoresKnown && (
              <div className="gstat gstat--outside">
                <span className="gstat__label">IMDb</span>
                {imdb !== null ? (
                  <span className="gstat__value">
                    {imdb.toFixed(1)}
                    <small>/10{live.imdb_votes ? ` · ${formatVotes(live.imdb_votes)}` : ''}</small>
                  </span>
                ) : (
                  <span className="gstat__value gstat__value--muted">Not available</span>
                )}
              </div>
            )}
            {scoresKnown && (
              <div className="gstat gstat--outside">
                <span className="gstat__label">Rotten Tomatoes</span>
                {rt !== null ? (
                  <span className="gstat__value">{rt}%<small> critics</small></span>
                ) : (
                  <span className="gstat__value gstat__value--muted">Not available</span>
                )}
              </div>
            )}
          </div>

          <div className="glass__scroll">
            {movie.overview ? (
              <p className="glass__overview">{movie.overview}</p>
            ) : loadingDetails ? (
              <p className="glass__overview glass__overview--loading" aria-busy="true">Loading details…</p>
            ) : null}

            {(movie.directors?.length > 0 || movie.cast?.length > 0) && (
              <dl className="glass__credits">
                {movie.directors?.length > 0 && (
                  <div>
                    <dt>{movie.directors.length > 1 ? 'Directors' : 'Director'}</dt>
                    <dd>{movie.directors.join(', ')}</dd>
                  </div>
                )}
                {movie.cast?.length > 0 && (
                  <div>
                    <dt>Cast</dt>
                    <dd>{movie.cast.join(', ')}</dd>
                  </div>
                )}
              </dl>
            )}

            {movie.tmdb_id && <WhereToWatch tmdbId={movie.tmdb_id} />}
          </div>

          {watchError && <p className="glass__error" role="alert">{watchError}</p>}
          <footer className="glass__actions">
            {ranked ? (
              <>
                <span className="glass__ranked">
                  <Icon name="check" size={16} />
                  Ranked #{myRank}
                </span>
                {count > 1 && (
                  <button type="button" className="btn btn--light" onClick={() => onRerank(movie)}>
                    <Icon name="swords" size={16} />
                    Rerank
                  </button>
                )}
              </>
            ) : unreleased ? (
              // No ranking (or review) before release.
              signedIn ? (
                <span className="glass__ranked glass__ranked--upcoming">
                  <Icon name="calendar" size={16} />
                  Rank it from {releaseText}
                </span>
              ) : (
                <button type="button" className="btn btn--accent" onClick={() => (onSignIn ?? onRank)(movie)}>
                  <Icon name="bookmark" size={16} />
                  Log in to bookmark
                </button>
              )
            ) : (
              <button type="button" className="btn btn--accent" onClick={() => onRank(movie)}>
                <Icon name="swords" size={16} />
                {signedIn ? 'Rank it' : 'Log in to rank'}
              </button>
            )}
            {signedIn && !ranked && movie.tmdb_id && (
              <button type="button" className="btn btn--light" onClick={toggleWatchlist} disabled={watchBusy} aria-pressed={onWatchlist}>
                <Icon name={onWatchlist ? 'check' : 'bookmark'} size={16} />
                {onWatchlist ? 'On your watchlist' : 'Save to watchlist'}
              </button>
            )}
            <span className="glass__links">
              {movie.imdb_id && (
                <a href={`https://www.imdb.com/title/${movie.imdb_id}/`} target="_blank" rel="noreferrer">IMDb</a>
              )}
              {movie.tmdb_id && (
                <a href={`https://www.themoviedb.org/movie/${movie.tmdb_id}`} target="_blank" rel="noreferrer">TMDB</a>
              )}
            </span>
          </footer>
        </div>
      </article>
    </div>
  )
}
