import { useEffect, useId, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import Poster from './Poster.jsx'
import { getCatalog, imageUrl, movieFromDb, posterUrl, searchMovies as searchCatalog } from '../lib/localStore.js'
import { getPersonMovies, searchMovies as searchTmdb, searchPeople } from '../lib/movies.js'

const DEBOUNCE_MS = 250
const LIMIT = 7
const ACTOR_LIMIT = 40
// TMDb's movie genres, in the order the chips show.
const GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Science Fiction', 'Thriller']

// Header search: typing shows a dropdown of the top matches (TMDb through our
// API, falling back to the built-in catalog), with a row of genre chips to
// narrow them. With no text, a genre chip browses the catalog by genre.
// Matching actors show above the movies; picking one lists their movies, and
// the genre chips narrow those too.
// Picking a result opens its details. Esc / click outside closes.
export default function SearchBar({ onOpen }) {
  const [query, setQuery] = useState('')
  const [genre, setGenre] = useState(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  // { query, results, live } for the latest finished search
  const [live, setLive] = useState(null)
  // { query, list } for the latest finished actor search
  const [people, setPeople] = useState(null)
  // The actor whose movies are showing: { id, name }, and { id, results, failed } once loaded
  const [person, setPerson] = useState(null)
  const [credits, setCredits] = useState(null)
  const wrap = useRef(null)
  const input = useRef(null)
  const listId = useId()
  const q = query.trim()

  useEffect(() => {
    if (!q) return undefined
    let current = true
    const timer = setTimeout(() => {
      searchTmdb(q).then(
        (rows) => current && setLive({ query: q, results: rows.map(movieFromDb).filter(Boolean), live: true }),
        () => current && setLive({ query: q, results: searchCatalog(q, 40), live: false }),
      )
      searchPeople(q).then(
        (list) => current && setPeople({ query: q, list }),
        () => current && setPeople({ query: q, list: [] }),
      )
    }, DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [q])

  useEffect(() => {
    if (!person) return undefined
    let current = true
    getPersonMovies(person.id).then(
      (rows) => current && setCredits({ id: person.id, results: rows.map(movieFromDb).filter(Boolean) }),
      () => current && setCredits({ id: person.id, results: [], failed: true }),
    )
    return () => { current = false }
  }, [person])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && close()
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && close()
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  // Closing the panel ends the search, so a genre chip never silently
  // carries over into the next search (usability study: popular titles
  // "missing" because Action was still selected from earlier).
  function close() {
    setOpen(false)
    setActive(-1)
    setGenre(null)
    setPerson(null)
    input.current?.blur()
  }

  const done = q && live?.query === q ? live : null
  const doneCredits = person && credits?.id === person.id ? credits : null
  const searching = person ? !doneCredits : Boolean(q) && !done
  const base = person ? doneCredits?.results ?? [] : q ? (done?.results ?? []) : genre ? getCatalog() : []
  const results = base.filter((m) => !genre || m.genres?.includes(genre)).slice(0, person ? ACTOR_LIMIT : LIMIT)
  const actors = !person && done && people?.query === q ? people.list : []
  // How many matches the genre chip is hiding, so the filter is never silent.
  const hidden = (q || person) && genre && !searching ? base.length - base.filter((m) => m.genres?.includes(genre)).length : 0
  const showPanel = open && (q || genre || person)

  function pick(movie) {
    close()
    onOpen(movie.id)
  }

  function onKeyDown(e) {
    if (!showPanel) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const movie = results[active] ?? results[0]
      if (movie) pick(movie)
    }
  }

  return (
    <div className="sbar" ref={wrap} role="search">
      <Icon name="search" size={18} className="nav__search-icon" />
      <input
        ref={input}
        className="nav__search-input"
        type="search"
        role="combobox"
        placeholder="Search movie titles..."
        aria-label="Search movies"
        aria-expanded={Boolean(showPanel)}
        aria-controls={showPanel ? listId : undefined}
        aria-activedescendant={showPanel && results[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        value={query}
        autoComplete="off"
        spellCheck="false"
        onChange={(e) => {
          setQuery(e.target.value)
          setPerson(null)
          setActive(-1)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {(q || genre) && (
        <button
          type="button"
          className="sbar__clear"
          aria-label="Clear search"
          onClick={() => {
            setQuery('')
            setGenre(null)
            setPerson(null)
            setActive(-1)
            input.current?.focus()
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}

      {showPanel && (
        <div className="sbar__panel">
          <div className="sbar__genres" role="group" aria-label="Filter by genre">
            {GENRES.map((g) => (
              <button
                key={g}
                type="button"
                className={`sbar__genre${genre === g ? ' is-on' : ''}`}
                aria-pressed={genre === g}
                onClick={() => {
                  setGenre((cur) => (cur === g ? null : g))
                  setActive(-1)
                }}
              >
                {g}
              </button>
            ))}
          </div>

          {hidden > 0 && (
            <p className="sbar__filter" role="status">
              Showing {genre} only · {hidden} more {hidden === 1 ? 'match' : 'matches'} in all genres
              <button type="button" className="sbar__showall" onClick={() => { setGenre(null); setActive(-1) }}>Show all</button>
            </p>
          )}
          {person && (
            <p className="sbar__filter" role="status">
              Movies with {person.name}
              <button type="button" className="sbar__showall" onClick={() => { setPerson(null); setActive(-1) }}>Back to results</button>
            </p>
          )}
          {actors.length > 0 && (
            <div className="sbar__people" role="group" aria-label="Actors">
              {actors.map((a) => (
                <button key={a.id} type="button" className="sbar__item sbar__actor" onClick={() => { setPerson({ id: a.id, name: a.name }); setActive(-1) }}>
                  <Poster title={a.name} src={imageUrl(a.profile_path, 'w92')} size="sm" />
                  <span className="sbar__text">
                    <span className="sbar__title">{a.name}</span>
                    <span className="sbar__meta">Actor · see their movies</span>
                  </span>
                  <Icon name="chevron" size={16} className="sbar__go" />
                </button>
              ))}
            </div>
          )}
          <ul className={`sbar__list${searching ? ' is-stale' : ''}`} id={listId} role="listbox" aria-label="Search results">
            {results.length === 0 ? (
              actors.length > 0 ? null : <li className="sbar__empty">
                {searching ? 'Searching…' : person ? (doneCredits.failed ? `Couldn’t load ${person.name}’s movies. Try again.` : `No ${genre ? `${genre.toLowerCase()} ` : ''}movies found for ${person.name}.`) : q ? `No ${genre ? `${genre.toLowerCase()} ` : ''}movies match “${q}”.` : `No ${genre.toLowerCase()} movies in the catalog yet.`}
                {!searching && (q || person) && genre && base.length > 0 && (
                  <>
                    {' '}
                    <button type="button" className="sbar__showall" onClick={() => { setGenre(null); setActive(-1) }}>
                      Show all {base.length} {base.length === 1 ? 'match' : 'matches'}
                    </button>
                  </>
                )}
              </li>
            ) : (
              results.map((movie, i) => (
                <li
                  key={movie.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`sbar__item${i === active ? ' is-active' : ''}`}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => pick(movie)}
                >
                  <Poster title={movie.title} src={posterUrl(movie, 'w92')} size="sm" />
                  <span className="sbar__text">
                    <span className="sbar__title">{movie.title}</span>
                    <span className="sbar__meta">{[movie.year, movie.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}</span>
                  </span>
                  <Icon name="chevron" size={16} className="sbar__go" />
                </li>
              ))
            )}
          </ul>
          {done && !done.live && (
            <p className="sbar__note">Live search is unavailable, showing SceneIt's built-in movies.</p>
          )}
        </div>
      )}
    </div>
  )
}
