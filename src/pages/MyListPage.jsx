import { useState } from 'react'
import ConfirmRemoveDialog from '../components/ConfirmRemoveDialog.jsx'
import Icon from '../components/Icon.jsx'
import Poster from '../components/Poster.jsx'
import { tierRanks } from '../features/ranking/binaryInsertion.js'
import Segmented from '../components/Segmented.jsx'
import UpcomingSection from '../features/upcoming/UpcomingSection.jsx'
import { ArtIcon, CineStage } from '../features/library/CineStage.jsx'
import {
  categoryOfMovie,
  countByCategory,
  moviesUntilScores,
  SCORE_CATEGORIES,
  SCORE_UNLOCK,
  scoreTiers,
  tierListOf,
} from '../features/ranking/scores.js'
import { posterUrl } from '../lib/localStore.js'
import { removeMovie } from '../lib/supabaseStore.js'
import { useMyTiers } from '../lib/useMyList.js'

// The signed-in user's ranked list. Starts empty; "Rank a movie" opens search.
// Tied movies share a rank. Scores appear once 10+ movies are ranked, and
// with them a filter by the category picked when ranking (Loved it / It was
// okay / Not a fan). The same movies can also be shown as a tier list (S to F).
// highlightId briefly marks the movie that was just ranked.
// The cinema stage (curtains, seats, popcorn) is one supplied plate behind the
// live list: the wide version on desktop, the square concept on narrow screens.
export default function MyListPage({ onAdd, onRerank, onOpen, highlightId }) {
  const tiers = useMyTiers()
  const ranks = tierRanks(tiers)
  const count = tiers.reduce((n, tier) => n + tier.length, 0)
  const scores = scoreTiers(tiers)
  const toUnlock = moviesUntilScores(count)
  const [removing, setRemoving] = useState(null) // id of the movie being removed
  const [removeError, setRemoveError] = useState(null)
  const [confirming, setConfirming] = useState(null) // movie awaiting remove confirmation
  // 'all' | a category id | 'tiers'
  const [view, setView] = useState('all')
  // Categories need scores (10+ movies); without them only All and Tier list apply.
  const activeView = view === 'tiers' || scores ? view : 'all'
  const counts = countByCategory(tiers)
  const options = [
    { id: 'all', label: `All · ${count}` },
    ...(scores ? SCORE_CATEGORIES.map((c) => ({ id: c.id, label: `${c.label} · ${counts[c.id]}` })) : []),
    { id: 'tiers', label: 'Tier list' },
  ]
  const category = SCORE_CATEGORIES.find((c) => c.id === activeView)
  const shows = (movie) => !category || categoryOfMovie(movie) === activeView
  const shownCount = category ? counts[activeView] : count

  async function remove(movie) {
    setRemoving(movie.id)
    setRemoveError(null)
    try {
      await removeMovie(movie.id)
    } catch (error) {
      setRemoveError(error.message)
    } finally {
      setRemoving(null)
    }
  }

  return (
    <CineStage art="my-list" className="cine-mylist">
      <section className="page">
        <header className="page__head">
          <div>
            <h1 className="page__title cine-title">
              <ArtIcon name="my-list-clapper" size={38} className="cine-title__lead" />
              My List
              <ArtIcon name="my-list-yellow-ticks" size={30} className="cine-title__ticks" />
            </h1>
            <p className="page__sub">
              {count
                ? `${count} ranked ${count === 1 ? 'movie' : 'movies'}`
                : 'Every movie you rank lands here, best at the top.'}
            </p>
          </div>
          {count > 0 && (
            <button type="button" className="btn btn--accent" onClick={onAdd}>
              <Icon name="swords" size={18} />
              Rank a movie
            </button>
          )}
        </header>

        {confirming && (
          <ConfirmRemoveDialog
            title={confirming.title}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              remove(confirming)
              setConfirming(null)
            }}
          />
        )}

        {removeError && (
          <div className="notice notice--error" role="alert">
            <span>{removeError}</span>
            <button type="button" className="row__btn" onClick={() => setRemoveError(null)}>Dismiss</button>
          </div>
        )}

        {count > 0 && !scores && (
          <div className="unlock" role="status">
            <div className="unlock__text">
              <strong>Rank {toUnlock} more {toUnlock === 1 ? 'movie' : 'movies'} to unlock scores</strong>
              <span>Once you've ranked {SCORE_UNLOCK}, every movie gets a score out of 10 based on how you felt about it and where it sits.</span>
            </div>
            <div
              className="unlock__bar"
              role="progressbar"
              aria-label="Movies ranked toward scores"
              aria-valuemin={0}
              aria-valuemax={SCORE_UNLOCK}
              aria-valuenow={count}
            >
              <span style={{ width: `${(count / SCORE_UNLOCK) * 100}%` }} />
            </div>
          </div>
        )}

        {count > 0 && (
          <div className="listfilter">
            <Segmented label="Filter or view" options={options} value={activeView} onChange={setView} />
            <span className="listfilter__range" role="status">
              {category && (
                <>Showing {shownCount} of {count} · <span>Scores {category.range}</span></>
              )}
            </span>
            {activeView === 'tiers' && <span className="listfilter__range">{scores ? 'Rows cut by score' : 'Rows cut by position until scores unlock'}</span>}
          </div>
        )}

        {count > 0 && activeView === 'tiers' ? (
          <TierList tiers={tiers} onOpen={onOpen} highlightId={highlightId} />
        ) : count > 0 && shownCount === 0 ? (
          <div className="notice" role="status">
            <span>No movies in “{category.label}” yet.</span>
            <button type="button" className="row__btn" onClick={() => setView('all')}>Show all</button>
          </div>
        ) : count === 0 ? (
          <div className="empty">
            <div className="empty__stack" aria-hidden="true">
              <span /><span /><span />
            </div>
            <h2 className="empty__title">Your list is empty</h2>
            <p className="empty__text">
              Add a movie you've watched to start your ranking. After the first one,
              SceneIt asks you to compare each new movie head-to-head.
            </p>
            <button type="button" className="btn btn--accent" onClick={onAdd}>
              <Icon name="swords" size={18} />
              Rank a movie
            </button>
          </div>
        ) : (
          <ol key={activeView} className="board listfilter__results">
            {tiers.map((tier, t) =>
              tier.map((movie, k) => {
                if (!shows(movie)) return null
                const isTied = tier.length > 1
                const classes = ['row', 'row--mine', 'row--link']
                if (isTied) classes.push('is-tied')
                if (isTied && k === 0) classes.push('is-tie-start')
                if (isTied && k === tier.length - 1) classes.push('is-tie-end')
                if (movie.id === highlightId) classes.push('is-new')
                return (
                  <li className={classes.join(' ')} key={movie.id} onClick={() => onOpen(movie.id)}>
                    <span className="row__rank">{ranks[t]}</span>
                    <Poster title={movie.title} src={posterUrl(movie, 'w154')} size="sm" />
                    <div className="row__info">
                      <button type="button" className="row__title row__link" onClick={(e) => { e.stopPropagation(); onOpen(movie.id) }}>
                        {movie.title}
                      </button>
                      <span className="row__meta">
                        {movie.year}
                        {isTied && <span className="chip">Tied</span>}
                      </span>
                    </div>
                    <div className="row__end">
                      <div className="row__actions" onClick={(e) => e.stopPropagation()}>
                        {count > 1 && (
                          <button type="button" className="row__btn" onClick={() => onRerank(movie)} aria-label={`Rerank ${movie.title}`}>
                            Rerank
                          </button>
                        )}
                        <button
                          type="button"
                          className="row__btn"
                          onClick={() => setConfirming(movie)}
                          disabled={removing !== null}
                          aria-label={`Remove ${movie.title}`}
                        >
                          {removing === movie.id ? 'Removing…' : 'Remove'}
                        </button>
                      </div>
                      {scores && (
                        <div className="row__stat">
                          <span className="row__value">{scores.get(movie.id).toFixed(1)}</span>
                          <span className="row__label">score</span>
                        </div>
                      )}
                    </div>
                  </li>
                )
              }),
            )}
          </ol>
        )}

        {/* Bookmarked movies that aren't out yet. Below the ranked list, so the
            list keeps its place. */}
        <UpcomingSection onOpen={onOpen} />
      </section>
    </CineStage>
  )
}

// Tier-maker view: one row per tier, S at the top, posters left to right in
// rank order. Empty rows stay so the scale reads the same for everyone.
function TierList({ tiers, onOpen, highlightId }) {
  const rows = tierListOf(tiers)
  return (
    <div className="tierlist listfilter__results" role="list" aria-label="Tier list">
      {rows.map((row) => (
        <div key={row.id} className="tierlist__row" role="listitem" style={{ '--tier': row.color }}>
          <span className="tierlist__label" aria-label={`Tier ${row.id}`}>{row.id}</span>
          <div className="tierlist__movies">
            {row.movies.map((movie) => (
              <button
                key={movie.id}
                type="button"
                className={`tierlist__movie${movie.id === highlightId ? ' is-new' : ''}`}
                onClick={() => onOpen(movie.id)}
                title={movie.title}
                aria-label={movie.title}
              >
                <Poster title={movie.title} src={posterUrl(movie, 'w154')} size="sm" />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
