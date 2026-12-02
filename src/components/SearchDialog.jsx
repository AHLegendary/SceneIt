import { useEffect, useId, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import Poster from './Poster.jsx'
import { getSuggestions, movieFromDb, posterUrl, searchMovies as searchCatalog } from '../lib/localStore.js'
import { searchMovies as searchTmdb } from '../lib/movies.js'
import { isUpcoming } from '../lib/releaseDates.js'
import { useMyList } from '../lib/useMyList.js'
import useFocusTrap from '../lib/useFocusTrap.js'

const DEBOUNCE_MS = 300
const LIVE_ERROR = "Live search isn't working right now, so these are only SceneIt's built-in movies."

// Search every movie on TMDb (through our API) and pick one to rank; the
// title opens its details.
// Typing waits briefly before searching so we don't send a request per key.
// If the API fails, it falls back to the built-in catalog.
// Esc or clicking outside closes it.
export default function SearchDialog({ initialQuery = '', signedIn = true, onClose, onPick, onOpen }) {
  const [query, setQuery] = useState(initialQuery)
  const list = useMyList()
  const input = useRef(null)
  const titleId = useId()
  const trapRef = useFocusTrap()
  // { query, results, error } for the latest finished search
  const [live, setLive] = useState(null)

  const inList = new Set(list.map((m) => m.id))
  const trimmed = query.trim()

  useEffect(() => {
    if (!trimmed) return undefined
    let current = true // ignore answers for an older query
    const timer = setTimeout(() => {
      searchTmdb(trimmed).then(
        (rows) => current && setLive({ query: trimmed, results: rows.map(movieFromDb).filter(Boolean), error: null }),
        () => current && setLive({ query: trimmed, results: searchCatalog(trimmed), error: LIVE_ERROR }),
      )
    }, DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [trimmed])

  const done = trimmed && live?.query === trimmed ? live : null
  const searching = Boolean(trimmed) && !done
  // While a search is running, keep showing the previous results instead of
  // flashing an empty list.
  // Popular picks skip what's already ranked; search results keep them,
  // marked "Ranked", since the user went looking for that title.
  const results = !trimmed ? getSuggestions({ exclude: inList }) : done ? done.results : live?.results ?? []
  const outOfPicks = !trimmed && results.length === 0

  useEffect(() => {
    const el = input.current
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
    // Esc closes the top-most panel only; movie details can sit on top of search.
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('.overlay--top') && onClose()
    window.addEventListener('keydown', onKey)
    // keep the page behind from scrolling while the dialog is open
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={trapRef} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="dialog__head">
          <h2 className="dialog__title" id={titleId}>
            <Icon name="swords" size={22} />
            Rank a movie
          </h2>
          <button type="button" className="dialog__close" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <label className="search">
          <svg className="search__icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
            <path d="M16 16l4.5 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            className="search__input"
            type="search"
            placeholder="Search for a movie you've watched"
            aria-label="Search movies"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck="false"
          />
        </label>

        <p className="dialog__section" aria-live="polite">
          {outOfPicks
            ? ''
            : !trimmed
            ? 'Popular picks'
            : searching
              ? 'Searching…'
              : results.length
                ? `${results.length} ${results.length === 1 ? 'result' : 'results'}`
                : ''}
        </p>

        {done?.error && (
          <p className="notice notice--error dialog__notice" role="alert">
            <span>{done.error}</span>
          </p>
        )}

        {outOfPicks ? (
          <p className="dialog__empty">You've ranked all our popular picks. Search above for any other movie.</p>
        ) : done && results.length === 0 ? (
          <p className="dialog__empty">No movies match “{trimmed}”. Try another title.</p>
        ) : (
          <ul className={`results${searching ? ' is-stale' : ''}`}>
            {results.map((movie) => {
              const added = inList.has(movie.id)
              // Not out yet: can't be ranked; the row still opens its details.
              const soon = !added && isUpcoming(movie)
              return (
                <li className="result" key={movie.id} onClick={() => onOpen(movie.id)}>
                  <Poster title={movie.title} src={posterUrl(movie, 'w154')} size="sm" />
                  <div className="row__info">
                    <button type="button" className="row__title row__link" onClick={(e) => { e.stopPropagation(); onOpen(movie.id) }}>
                      {movie.title}
                    </button>
                    <span className="row__meta">
                      {[movie.year, movie.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn--sm${added || soon ? ' is-done' : ' btn--accent'}`}
                    disabled={added || soon}
                    onClick={(e) => { e.stopPropagation(); onPick(movie) }}
                    aria-label={added ? `${movie.title} is already ranked` : soon ? `${movie.title} isn't out yet` : signedIn ? `Rank ${movie.title}` : `Log in to rank ${movie.title}`}
                  >
                    {added ? 'Ranked' : soon ? 'Coming soon' : 'Rank'}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
