import { useEffect, useId, useMemo, useState } from 'react'
import { SearchField } from '../components/CommunitySearch.jsx'
import Icon from '../components/Icon.jsx'
import Segmented from '../components/Segmented.jsx'
import { fetchLeaderboard } from '../lib/leaderboard.js'
import { imageUrl, posterUrl } from '../lib/localStore.js'
import { useMyTiers } from '../lib/useMyList.js'

const PERIOD_OPTIONS = [
  { id: 'all', label: 'All Time' },
  { id: 'monthly', label: 'This Month' },
  { id: 'weekly', label: 'This Week' },
]
const CATEGORY_OPTIONS = [
  { id: 'highest', label: 'Highest Ranked', icon: 'crown' },
  { id: 'watched', label: 'Most Watched', icon: 'bars' },
]

// The board holds this many movies (the database's maximum); search and the
// "Show more" list work within it.
const BOARD_SIZE = 100
// Rows shown below the podium before "Show more".
const LIST_STEP = 10

const EMPTY_TEXT = {
  all: "No one's ranked anything yet. Rank a few movies to get it started.",
  weekly: "No one's ranked anything this week yet. Rank a few movies to get it started.",
  monthly: "No one's ranked anything this month yet. Rank a few movies to get it started.",
}

// Lowercase and strip accents, so "amelie" finds "Amélie".
const fold = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// "2h 28m" from minutes; null when unknown.
function runtimeText(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return null
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

// The community's movie leaderboard: the top three on a podium, the rest in a
// ranked list. Filters: Highest Ranked / Most Watched, All Time / This Month /
// This Week, and a genre (ranked within that genre). The search finds a movie
// on the current board and keeps its real rank (#27 stays #27).
// Reloads when the filters change, and when the signed-in user's list changes
// so their own rankings show up right away.
export default function LeaderboardPage({ onOpen }) {
  const [period, setPeriod] = useState('all')
  const [category, setCategory] = useState('highest')
  const [genre, setGenre] = useState('')
  const [typed, setTyped] = useState('')
  // How many rows below the podium are showing, for which board.
  const [more, setMore] = useState({ key: null, n: LIST_STEP })
  const myTiers = useMyTiers()
  const [attempt, setAttempt] = useState(0) // bumped by "Try again"
  // { key, rows, error }: key says which filters the result is for, so a
  // filter change shows "Loading" instead of the previous board.
  const [result, setResult] = useState(null)
  // Genres to offer: from the whole board for this period and sort (so they
  // stay listed while one of them is picked).
  const [genres, setGenres] = useState([])
  const key = `${period}-${category}-${genre}`

  useEffect(() => {
    let current = true // ignore answers that arrive after the filters changed
    fetchLeaderboard(period, category, BOARD_SIZE, genre || null).then(
      (rows) => current && setResult({ key, rows, error: null }),
      (error) => current && setResult({ key, rows: [], error: error.message }),
    )
    return () => {
      current = false
    }
  }, [period, category, genre, key, myTiers, attempt])

  useEffect(() => {
    let current = true
    fetchLeaderboard(period, category, BOARD_SIZE).then(
      (rows) => {
        if (!current) return
        const all = new Set(rows.flatMap((movie) => movie.genres ?? []))
        setGenres([...all].sort((a, b) => a.localeCompare(b)))
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [period, category, myTiers])

  const loaded = result?.key === key ? result : null
  // A new board starts with the first rows again.
  const shown = more.key === key ? more.n : LIST_STEP
  const rows = useMemo(() => loaded?.rows ?? [], [loaded])
  const search = fold(typed.trim())
  const matches = useMemo(() => (search ? rows.filter((movie) => fold(movie.title).includes(search)) : null), [rows, search])

  const genreChoices = genre && !genres.includes(genre) ? [...genres, genre].sort() : genres
  const valueOf = (movie) => (category === 'watched'
    ? { text: movie.rankers.toLocaleString(), unit: movie.rankers === 1 ? 'ranker' : 'rankers' }
    : { text: movie.score.toFixed(1), unit: null })

  let content
  if (!loaded) {
    content = <p className="cm-muted" role="status">Loading the leaderboard…</p>
  } else if (loaded.error) {
    content = (
      <div className="notice notice--error" role="alert">
        <span>{loaded.error}</span>
        <button type="button" className="btn btn--sm" onClick={() => { setResult(null); setAttempt((n) => n + 1) }}>
          Try again
        </button>
      </div>
    )
  } else if (rows.length === 0) {
    content = (
      <div className="cm-empty" role="status">
        <p>{genre ? `No ${genre} movies on this leaderboard yet.` : EMPTY_TEXT[period]}</p>
        {genre && <button type="button" className="cm-linkbtn" onClick={() => setGenre('')}>Show all genres</button>}
      </div>
    )
  } else if (matches) {
    content = matches.length === 0 ? (
      <div className="cm-empty" role="status">
        <p>No movie on this leaderboard matches “{typed.trim()}”.</p>
        <button type="button" className="cm-linkbtn" onClick={() => setTyped('')}>Clear search</button>
      </div>
    ) : (
      <RankList rows={matches} valueOf={valueOf} onOpen={onOpen} label={`Leaderboard movies matching ${typed.trim()}`} />
    )
  } else {
    const rest = rows.slice(3)
    content = (
      <>
        <Podium rows={rows.slice(0, 3)} valueOf={valueOf} onOpen={onOpen} />
        {rest.length > 0 && <RankList rows={rest.slice(0, shown)} valueOf={valueOf} onOpen={onOpen} label="More ranked movies" />}
        {rest.length > shown && (
          <button type="button" className="cm-more" onClick={() => setMore({ key, n: shown + LIST_STEP })}>
            Show more
          </button>
        )}
      </>
    )
  }

  return (
    <section className="page cm-page cm-board">
      <header className="cm-head cm-head--center">
        <h1 className="cm-title"><Icon name="cup" size={42} strokeWidth={1.9} />Movie Leaderboard</h1>
        <p className="cm-sub">The highest-ranked movies on SceneIt, based on community rankings.</p>
      </header>

      <SearchField
        className="cm-search--wide"
        value={typed}
        onChange={setTyped}
        onClear={() => setTyped('')}
        placeholder="Search for a movie..."
        label="Search this leaderboard for a movie"
      />

      <div className="cm-toolbar cm-toolbar--board">
        <IconSegmented label="Sort by" options={CATEGORY_OPTIONS} value={category} onChange={setCategory} />
        <span className="cm-toolbar__divider" aria-hidden="true" />
        <Segmented label="Time period" options={PERIOD_OPTIONS} value={period} onChange={setPeriod} />
        <GenreSelect value={genre} options={genreChoices} onChange={setGenre} />
      </div>

      {matches && rows.length > 0 && (
        <p className="cm-muted cm-board__note" role="status">
          {matches.length === 0 ? 'No matches' : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`} in the top {rows.length}
        </p>
      )}

      {content}
    </section>
  )
}

// The same pill control as Segmented, with an icon on each option.
function IconSegmented({ label, options, value, onChange }) {
  return (
    <div className="seg cm-seg-icons" role="radiogroup" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="radio"
          aria-checked={value === opt.id}
          className={`seg__opt${value === opt.id ? ' is-active' : ''}`}
          onClick={() => onChange(opt.id)}
        >
          <Icon name={opt.icon} size={20} />
          {opt.label}
        </button>
      ))}
    </div>
  )
}

function GenreSelect({ value, options, onChange }) {
  const id = useId()
  return (
    <label className="cm-select cm-select--genre" htmlFor={id}>
      <span className="sr-only">Genre</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All Genres</option>
        {options.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <Icon name="chevronDown" size={18} className="cm-select__chevron" />
    </label>
  )
}

// The top three on a stage: 2nd left, 1st in the middle (crown, laurels, gold),
// 3rd right, each poster standing on its own lit cylinder with a rank medal,
// the title and the score on the cylinder's front. Fewer than three movies:
// the empty places are simply left out.
function Podium({ rows, valueOf, onOpen }) {
  const order = [rows[1], rows[0], rows[2]].filter(Boolean)
  return (
    <div className="cm-podium">
      <div className="cm-podium__stage" aria-hidden="true" />
      <ol className="cm-podium__list" aria-label="Top three">
        {order.map((movie) => {
          const value = valueOf(movie)
          return (
            <li key={movie.id} className={`cm-pod cm-pod--${movie.rank}`}>
              <span className="cm-pod__cyl" aria-hidden="true" />
              <button type="button" className="cm-pod__btn" onClick={() => onOpen(movie.id)} aria-label={`#${movie.rank} ${movie.title}, ${value.text}${value.unit ? ` ${value.unit}` : ''}. Open details`}>
                {movie.rank === 1 && (
                  <>
                    <img className="cm-pod__crown" src="/community/crown.svg" alt="" />
                    <img className="cm-pod__laurel cm-pod__laurel--left" src="/community/laurel.svg" alt="" />
                    <img className="cm-pod__laurel cm-pod__laurel--right" src="/community/laurel.svg" alt="" />
                  </>
                )}
                <span className="cm-pod__poster">
                  <PosterFill movie={movie} />
                </span>
                <span className="cm-pod__medal">{movie.rank}</span>
                <span className="cm-pod__title">{movie.title}</span>
                <span className="cm-score cm-pod__score">
                  {value.text}
                  {value.unit && <small> {value.unit}</small>}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// A movie's poster filling its box (cover crop, never stretched), or a tinted
// placeholder with the title.
function PosterFill({ movie, wide = false }) {
  const [failed, setFailed] = useState(false)
  const src = wide ? imageUrl(movie.backdrop_path, 'w300') ?? posterUrl(movie, 'w185') : posterUrl(movie, 'w342')
  if (src && !failed) return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
  return <span className="cm-blank">{movie.title}</span>
}

// Ranked rows: rank, picture, title, genres and runtime, the value.
function RankList({ rows, valueOf, onOpen, label }) {
  return (
    <ol className="cm-list" aria-label={label}>
      {rows.map((movie) => {
        const value = valueOf(movie)
        const meta = [(movie.genres ?? []).slice(0, 2).join(' · '), runtimeText(movie.runtime)].filter(Boolean)
        return (
          <li key={movie.id} className="cm-row">
            <button type="button" className="cm-row__btn" onClick={() => onOpen(movie.id)}>
              <span className="cm-row__rank" aria-label={`Rank ${movie.rank}`}>{movie.rank}</span>
              <span className="cm-row__thumb"><PosterFill movie={movie} wide /></span>
              <span className="cm-row__info">
                <span className="cm-row__title">{movie.title}</span>
                {meta.length > 0 && <span className="cm-row__meta">{meta.join(' · ')}</span>}
              </span>
              <span className="cm-score cm-row__score">
                {value.text}
                {value.unit && <small> {value.unit}</small>}
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
