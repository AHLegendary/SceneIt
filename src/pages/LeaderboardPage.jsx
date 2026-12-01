import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SearchField } from '../components/CommunitySearch.jsx'
import Icon from '../components/Icon.jsx'
import Segmented from '../components/Segmented.jsx'
import BookmarkButton from '../features/upcoming/BookmarkButton.jsx'
import { CalendarIcon } from '../features/upcoming/BookmarkIcon.jsx'
import '../features/upcoming/upcoming.css'
import { fetchLeaderboard } from '../lib/leaderboard.js'
import { imageUrl, posterUrl } from '../lib/localStore.js'
import { formatReleaseDate } from '../lib/releaseDates.js'
import { fetchPopularUpcoming, POPULAR_UPCOMING_MAX } from '../lib/upcoming.js'
import { useMyTiers } from '../lib/useMyList.js'
import { useMyWatchlist } from '../lib/useWatchlist.js'
import { getWatchlist } from '../lib/watchlist.js'

const PERIOD_OPTIONS = [
  { id: 'all', label: 'All Time' },
  { id: 'monthly', label: 'This Month' },
  { id: 'weekly', label: 'This Week' },
]
const CATEGORY_OPTIONS = [
  { id: 'highest', label: 'Highest Ranked', icon: 'crown' },
  { id: 'watched', label: 'Most Watched', icon: 'bars' },
  { id: 'upcoming', label: 'Popular Upcoming', icon: 'calendar' },
]

// The board holds this many movies (the database's maximum); search and the
// "Show more" list work within it.
const BOARD_SIZE = 100
// Rows shown below the podium before "Show more".
const LIST_STEP = 10
// Popular Upcoming starts with the top ten (3 on the podium + 7), then ten
// more per "Show more", up to its 50.
const UPCOMING_FIRST = 7
const UPCOMING_STEP = 10

const SUBTITLE = {
  ranked: 'The highest-ranked movies on SceneIt, based on community rankings.',
  upcoming: 'The most anticipated upcoming movies on SceneIt, ranked by bookmarks.',
}
const UPCOMING_EMPTY = 'No upcoming movies have been bookmarked yet. Bookmark one from Upcoming Releases on Home to put it on the board.'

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
//
// Popular Upcoming is the third sort: movies not out yet, ranked by how many
// people bookmarked them (get_popular_upcoming, top 50). Same podium and
// list; no time or genre filter; each movie shows its bookmark total and
// release date, and a bookmark of your own. It reloads once a bookmark you
// change has been saved, and shows your change straight away meanwhile.
export default function LeaderboardPage({ onOpen, signedIn = false, onBookmarkSignIn }) {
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
  const upcoming = category === 'upcoming'
  const key = upcoming ? 'upcoming' : `${period}-${category}-${genre}`
  const watchlist = useMyWatchlist()
  const toolbarRef = useRef(null)
  useToolbarWrap(toolbarRef, upcoming)
  // Reload Popular Upcoming when a bookmark change has reached the database.
  const savedVersion = upcoming ? watchlist.version ?? 0 : 0

  useEffect(() => {
    let current = true // ignore answers that arrive after the filters changed
    // Which movies were bookmarked when this board was asked for, to show a
    // change made since then before the board reloads.
    const savedThen = new Set(getWatchlist().movies.map((m) => m.id))
    const request = upcoming ? fetchPopularUpcoming(POPULAR_UPCOMING_MAX) : fetchLeaderboard(period, category, BOARD_SIZE, genre || null)
    request.then(
      (rows) => current && setResult({ key, rows, error: null, savedThen }),
      (error) => current && setResult({ key, rows: [], error: error.message, savedThen }),
    )
    return () => {
      current = false
    }
  }, [period, category, genre, key, upcoming, myTiers, attempt, savedVersion])

  useEffect(() => {
    if (upcoming) return undefined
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
  }, [period, category, upcoming, myTiers])

  const loaded = result?.key === key ? result : null
  // A new board starts with the first rows again.
  const firstStep = upcoming ? UPCOMING_FIRST : LIST_STEP
  const step = upcoming ? UPCOMING_STEP : LIST_STEP
  const shown = more.key === key ? more.n : firstStep
  const rows = useMemo(() => loaded?.rows ?? [], [loaded])
  const search = fold(typed.trim())
  const matches = useMemo(() => (search ? rows.filter((movie) => fold(movie.title).includes(search)) : null), [rows, search])

  const genreChoices = genre && !genres.includes(genre) ? [...genres, genre].sort() : genres
  const savedNow = useMemo(() => new Set(watchlist.movies.map((m) => m.id)), [watchlist.movies])
  // Your own bookmark counts at once; the reload then confirms the total.
  const bookmarksOf = (movie) => {
    if (!signedIn || !loaded?.savedThen) return movie.bookmarks
    return Math.max(0, movie.bookmarks + (savedNow.has(movie.id) ? 1 : 0) - (loaded.savedThen.has(movie.id) ? 1 : 0))
  }
  const valueOf = (movie) => {
    if (upcoming) {
      const n = bookmarksOf(movie)
      return { text: n.toLocaleString(), unit: n === 1 ? 'bookmark' : 'bookmarks' }
    }
    return category === 'watched'
      ? { text: movie.rankers.toLocaleString(), unit: movie.rankers === 1 ? 'ranker' : 'rankers' }
      : { text: movie.score.toFixed(1), unit: null }
  }
  const upcomingRow = upcoming
    ? {
        metaOf: (movie) => (
          <>
            <CalendarIcon size={16} />
            <span className="up-row__date"><span className="up-row__label">Releases </span>{formatReleaseDate(movie.release_date)}</span>
            {movie.genres?.length > 0 && <span className="up-row__genres">· {movie.genres.slice(0, 2).join(' · ')}</span>}
          </>
        ),
        actionOf: (movie) => <BookmarkButton movie={movie} signedIn={signedIn} onSignIn={onBookmarkSignIn} className="up-bm--row" />,
      }
    : {}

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
    content = upcoming ? (
      <div className="cm-empty" role="status">
        <p>{UPCOMING_EMPTY}</p>
      </div>
    ) : (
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
      <RankList rows={matches} valueOf={valueOf} onOpen={onOpen} label={`Leaderboard movies matching ${typed.trim()}`} {...upcomingRow} />
    )
  } else {
    const rest = rows.slice(3)
    content = (
      <>
        <Podium rows={rows.slice(0, 3)} valueOf={valueOf} onOpen={onOpen} dateOf={upcoming ? (movie) => formatReleaseDate(movie.release_date) : null} />
        {rest.length > 0 && <RankList rows={rest.slice(0, shown)} valueOf={valueOf} onOpen={onOpen} label={upcoming ? 'More upcoming movies' : 'More ranked movies'} {...upcomingRow} />}
        {upcoming && (
          <p className="cm-muted cm-board__note up-board__count" role="status">
            Showing 1–{Math.min(rows.length, 3 + shown)} of {rows.length}
          </p>
        )}
        {rest.length > shown && (
          <button type="button" className="cm-more" onClick={() => setMore({ key, n: shown + step })}>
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
        <p className="cm-sub">{upcoming ? SUBTITLE.upcoming : SUBTITLE.ranked}</p>
      </header>

      <SearchField
        className="cm-search--wide"
        value={typed}
        onChange={setTyped}
        onClear={() => setTyped('')}
        placeholder="Search for a movie..."
        label="Search this leaderboard for a movie"
      />

      <div className="cm-toolbar cm-toolbar--board" ref={toolbarRef}>
        <IconSegmented label="Sort by" options={CATEGORY_OPTIONS} value={category} onChange={setCategory} />
        {/* Popular Upcoming has no time or genre filter. */}
        {!upcoming && (
          <>
            <span className="cm-toolbar__divider" aria-hidden="true" />
            <Segmented label="Time period" options={PERIOD_OPTIONS} value={period} onChange={setPeriod} />
            <GenreSelect value={genre} options={genreChoices} onChange={setGenre} />
          </>
        )}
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

// With three sorts the time control doesn't always fit beside them (e.g. at
// 1440 and 1366 wide). Then it starts the next row, and the divider between
// the two would hang alone at the end of the first row, so it's hidden. Fit
// is worked out from the controls' own widths (not from where they ended up),
// so hiding the divider can't flip the answer back.
function useToolbarWrap(ref, off) {
  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar || off) return undefined
    const measure = () => {
      const [sort, divider, period] = ['.cm-seg-icons', '.cm-toolbar__divider', '[aria-label="Time period"]'].map((q) => bar.querySelector(q))
      if (!sort || !divider || !period) return
      const css = getComputedStyle(divider)
      const dividerWidth = 1 + (parseFloat(css.marginLeft) || 0) + (parseFloat(css.marginRight) || 0)
      const needed = sort.offsetWidth + dividerWidth + period.offsetWidth
      bar.classList.toggle('is-wrapped', needed > bar.clientWidth + 0.5)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(bar)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref, off])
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
// Popular Upcoming passes dateOf: each movie's release date goes under its
// title (storyboard panel 7) and the total moves down a line.
function Podium({ rows, valueOf, onOpen, dateOf = null }) {
  const order = [rows[1], rows[0], rows[2]].filter(Boolean)
  return (
    <div className="cm-podium">
      <div className="cm-podium__stage" aria-hidden="true" />
      <ol className="cm-podium__list" aria-label="Top three">
        {order.map((movie) => {
          const value = valueOf(movie)
          return (
            <li key={movie.id} className={`cm-pod cm-pod--${movie.rank}${dateOf ? ' cm-pod--dated' : ''}`}>
              <span className="cm-pod__cyl" aria-hidden="true" />
              <button type="button" className="cm-pod__btn" onClick={() => onOpen(movie.id)} aria-label={`#${movie.rank} ${movie.title}${dateOf ? `, releases ${dateOf(movie)}` : ''}, ${value.text}${value.unit ? ` ${value.unit}` : ''}. Open details`}>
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
                {dateOf && <span className="cm-pod__date">{dateOf(movie)}</span>}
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
// Popular Upcoming passes metaOf (release date line) and actionOf (a bookmark
// beside the row's button, never inside it).
function RankList({ rows, valueOf, onOpen, label, metaOf, actionOf }) {
  return (
    <ol className="cm-list" aria-label={label}>
      {rows.map((movie) => {
        const value = valueOf(movie)
        const meta = [(movie.genres ?? []).slice(0, 2).join(' · '), runtimeText(movie.runtime)].filter(Boolean)
        return (
          <li key={movie.id} className={`cm-row${actionOf ? ' cm-row--action' : ''}`}>
            <button type="button" className="cm-row__btn" onClick={() => onOpen(movie.id)}>
              <span className="cm-row__rank" aria-label={`Rank ${movie.rank}`}>{movie.rank}</span>
              <span className="cm-row__thumb"><PosterFill movie={movie} wide /></span>
              <span className="cm-row__info">
                <span className="cm-row__title">{movie.title}</span>
                {metaOf ? (
                  <span className="cm-row__meta up-row__meta">{metaOf(movie)}</span>
                ) : (
                  meta.length > 0 && <span className="cm-row__meta">{meta.join(' · ')}</span>
                )}
              </span>
              <span className="cm-score cm-row__score">
                {value.text}
                {value.unit && <small> {value.unit}</small>}
              </span>
            </button>
            {actionOf?.(movie)}
          </li>
        )
      })}
    </ol>
  )
}
