import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../../components/Icon.jsx'
import Poster from '../../components/Poster.jsx'
import ReviewEditor from '../../components/ReviewEditor.jsx'
import { preloadSelectionFx, playSelectionFx, rankMovement } from './selectionFx.js'
import './rankingFlow.css'
import WatchedWithField from '../../components/WatchedWithField.jsx'
import { posterUrl } from '../../lib/localStore.js'
import { fetchWatchedWith, saveWatchedWith } from '../../lib/mentions.js'
import { moderateText } from '../../lib/moderation.js'
import { fetchMyReview, saveReview } from '../../lib/reviews.js'
import useFocusTrap from '../../lib/useFocusTrap.js'
import { getMyTiers, placeMovie } from '../../lib/supabaseStore.js'
import {
  answer,
  applyPlacement,
  finalPlacement,
  isDone,
  maxComparisons,
  NEW,
  nextOpponent,
  OPPONENT,
  startInsertion,
  TIE,
  tierRanks,
} from './binaryInsertion.js'
import {
  categoryOffset,
  getCategory,
  moviesUntilScores,
  SCORE_CATEGORIES,
  scoreTiers,
  tiersInCategory,
} from './scores.js'

// A tie has no winner or loser: a short symmetric glow, then the answer.
const TIE_MS = 750
const ART = '/sceneit-art'
const FEEL_ICONS = { loved: 'sentiment-heart', okay: 'sentiment-star', meh: 'sentiment-sad' }

// Rank of a movie in a list of tiers, or null if it isn't there.
function rankOf(tiers, id) {
  const ranks = tierRanks(tiers)
  const at = tiers.findIndex((tier) => tier.some((m) => m.id === id))
  return at === -1 ? null : ranks[at]
}

// Movie id -> canonical rank (tied movies share one) for a whole list.
function ranksById(tiers) {
  const ranks = tierRanks(tiers)
  const map = new Map()
  tiers.forEach((tier, i) => tier.forEach((m) => map.set(m.id, ranks[i])))
  return map
}

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Full-screen flow for placing one movie in My List: a newly watched movie,
// or one being reranked. First the user says how they felt about it (Loved
// it / It was okay / Not a fan), then head-to-head comparisons place it among
// the movies already in that category. A category with nothing in it yet
// needs no comparisons. The list is only saved once the last comparison is
// answered, so closing early leaves the ranking untouched. If the save fails,
// the result screen says so and offers a retry. Once it has saved, an optional
// review step comes before the result screen; the ranking is already safe by
// then, so skipping, failing or closing the review never loses it.
export default function CompareView({ movie, rerank = false, onClose, onRankAnother, onSeeList }) {
  // Snapshot the list once. When reranking, the movie is compared against
  // everything except itself.
  const [setup] = useState(() => {
    const current = getMyTiers()
    const others = current.map((tier) => tier.filter((m) => m.id !== movie.id)).filter((tier) => tier.length)
    const previous = current.flat().find((m) => m.id === movie.id)
    return {
      oldRank: rerank ? rankOf(current, movie.id) : null,
      oldCategory: previous?.category ?? null,
      others,
      // Every movie's rank before this whole ranking action, for the result
      // screen's up/down markers.
      beforeRanks: ranksById(current),
    }
  })
  const [category, setCategory] = useState(null)
  // Insertion states inside the chosen category; empty until one is picked.
  const [history, setHistory] = useState([])
  const saveStarted = useRef(false)
  // 'saving' | 'saved' | 'failed'
  const [saveStatus, setSaveStatus] = useState('saving')
  const [saveError, setSaveError] = useState(null)
  // Ranks read back from the saved list, once the save has succeeded.
  const [afterRanks, setAfterRanks] = useState(null)
  // True once the review step has been finished or skipped.
  const [reviewed, setReviewed] = useState(false)
  const titleId = useId()
  const trapRef = useFocusTrap()

  const state = history[history.length - 1] ?? null
  const done = state !== null && isDone(state)
  const opponent = state && !done ? nextOpponent(state) : null

  function pickCategory(id) {
    setCategory(id)
    setHistory([startInsertion(tiersInCategory(setup.others, id), movie)])
  }

  // A pick locks input, works out the answer once (existing binary insertion),
  // then plays the selection effect while the current pair stays on
  // screen: the winner keeps the repo's enlargement with the cyan glow and
  // ticks, the loser burns away. Only then is the answer applied, so the next
  // pair (or the save, after the last comparison) replaces this one in a
  // single render. Reduced motion, or art that failed to load, applies the
  // answer straight away.
  const [anim, setAnim] = useState(null) // { choice, phase: 'play' | 'hold' }
  const lock = useRef(false)
  const run = useRef(null) // { cancel, release } of the effect on screen
  const fxAssets = useRef(null)
  const reduced = useRef(false)
  const alive = useRef(true)
  const head = useRef(null)
  const slots = { [NEW]: useRef(null), [OPPONENT]: useRef(null) }
  const cards = { [NEW]: useRef(null), [OPPONENT]: useRef(null) }
  useEffect(() => {
    alive.current = true
    reduced.current = prefersReducedMotion()
    if (!reduced.current) {
      preloadSelectionFx()
        .then((assets) => { if (alive.current) fxAssets.current = assets })
        .catch((e) => console.error('Selection effect unavailable:', e))
    }
    return () => {
      alive.current = false
      run.current?.cancel()
      run.current = null
      lock.current = false
    }
  }, [])

  // The new pair is on screen (or the flow moved on): drop the old overlays
  // and masks before the browser paints, so the burned card can't flash back.
  useLayoutEffect(() => {
    if (!anim && run.current) {
      run.current.release()
      run.current = null
    }
  }, [anim])

  function commit(next) {
    lock.current = false
    setAnim(null)
    setHistory((h) => [...h, next])
  }

  // After the effect: the next comparison right away, or (last answer) hold
  // the burned pair while the ranking saves, then go to the existing result flow.
  function afterEffect(next, current) {
    if (!alive.current || run.current !== current) return
    if (!isDone(next)) return commit(next)
    setAnim((a) => (a ? { ...a, phase: 'hold' } : a))
    saveStarted.current = true
    save(next).then(() => {
      if (alive.current && run.current === current) commit(next)
    })
    return undefined
  }

  function choose(choice) {
    if (!state || done || lock.current) return
    lock.current = true
    const next = answer(state, choice)
    const assets = fxAssets.current
    if (reduced.current || (!assets && choice !== TIE)) return commit(next)

    let current
    if (choice === TIE) {
      let timer
      const finished = new Promise((resolve) => { timer = setTimeout(resolve, TIE_MS) })
      current = { cancel: () => clearTimeout(timer), release() {} }
      finished.then(() => afterEffect(next, current))
    } else {
      const loser = choice === NEW ? OPPONENT : NEW
      const fx = playSelectionFx({
        assets,
        winnerWrapper: slots[choice].current,
        loserWrapper: slots[loser].current,
        loserCard: cards[loser].current,
        // The atlases are drawn for a card on the right losing / on the left
        // winning: flip placement for the other side so the plume and the
        // ticks open outward, away from the VS ring, and fade anything above
        // the heading block so no text is covered.
        mirrorWinner: choice === OPPONENT,
        mirrorLoser: loser === NEW,
        clipTop: head.current ? head.current.getBoundingClientRect().bottom + 6 : null,
      })
      current = fx
      fx.done.then(({ cancelled }) => { if (!cancelled) afterEffect(next, current) })
    }
    run.current = current
    setAnim({ choice, phase: 'play' })
    return undefined
  }

  // Stops a pick that is still playing and puts the pair back as it was.
  function cancelPick() {
    run.current?.cancel()
    run.current = null
    lock.current = false
    setAnim(null)
  }

  // Undo the last comparison, or go back to the category question. During a
  // pick's effect, Back cancels that pick (it hasn't been applied yet).
  function undo() {
    if (anim) {
      if (anim.phase === 'play') cancelPick()
      return
    }
    if (history.length > 1) setHistory((h) => h.slice(0, -1))
    else {
      setCategory(null)
      setHistory([])
    }
  }

  async function save(final = state) {
    setSaveStatus('saving')
    try {
      await placeMovie(movie.id, { category, ...finalPlacement(final) })
      const saved = getMyTiers()
      setAfterRanks(saved.some((tier) => tier.some((m) => m.id === movie.id)) ? ranksById(saved) : null)
      setSaveStatus('saved')
    } catch (e) {
      setSaveError(e.message)
      setSaveStatus('failed')
    }
  }

  // Save once, when the last comparison is answered. Retries go through save().
  useEffect(() => {
    if (done && !saveStarted.current) {
      saveStarted.current = true
      save()
    }
  })

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      else if (done) return
      else if (!category) {
        const picked = SCORE_CATEGORIES[Number(e.key) - 1]
        if (picked) pickCategory(picked.id)
      }
      else if (e.key === 'ArrowLeft') choose(NEW)
      else if (e.key === 'ArrowRight') choose(OPPONENT)
      else if (e.key === 'ArrowDown' || e.key === '=' || e.key === ' ' || e.code === 'Space') {
        e.preventDefault() // space would also "click" whichever poster has focus
        choose(TIE)
      }
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  })

  // The whole list with the movie placed: its spot inside the category,
  // shifted down past the better categories.
  function placedTiers() {
    const { index, tied } = finalPlacement(state)
    const offset = categoryOffset(setup.others, category)
    return applyPlacement(setup.others, { ...movie, category }, { index: offset + index, tied })
  }

  let body
  let step = 'compare'
  if (!category) {
    step = 'sentiment'
    body = (
      <FeelingStep
        titleId={titleId}
        movie={movie}
        rerank={rerank}
        current={setup.oldCategory}
        onPick={pickCategory}
      />
    )
  } else if (done && !reviewed && saveStatus === 'saving') {
    step = 'review'
    body = <SavingStep titleId={titleId} />
  } else if (done && !reviewed && saveStatus === 'saved') {
    step = 'review'
    body = <ReviewStep titleId={titleId} movie={movie} onDone={() => setReviewed(true)} />
  } else if (done) {
    step = 'result'
    body = (
      <Placed
        titleId={titleId}
        movie={movie}
        category={category}
        tiers={placedTiers()}
        tied={finalPlacement(state).tied}
        oldRank={setup.oldRank}
        beforeRanks={setup.beforeRanks}
        afterRanks={afterRanks}
        saveStatus={saveStatus}
        saveError={saveError}
        onRetry={() => save()}
        onRankAnother={onRankAnother}
        onSeeList={onSeeList}
      />
    )
  } else {
    body = (
      <>
        <header className="compare__head" ref={head}>
          <img className="compare__brand" src="/logo.png" alt="SceneIt" />
          <p className="compare__round" aria-hidden="true">
            Ranking <strong>{state.comparisons + 1} / {maxComparisons(state.tiers.length)}</strong>
          </p>
          <h2 className="compare__title" id={titleId}>
            <img className="cine-icon cine-icon--trophy" src={`${ART}/icons/comparison-trophy.png`} alt="" aria-hidden="true" />
            Which did you like more?
          </h2>
          <p className="compare__progress" aria-live="polite">
            {getCategory(category).label} · Comparison {state.comparisons + 1} of up to {maxComparisons(state.tiers.length)}
          </p>
          <span className="compare__bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, ((state.comparisons + 1) / Math.max(1, maxComparisons(state.tiers.length))) * 100)}%` }} />
          </span>
        </header>

        <div className={`duel${anim ? ' is-animating' : ''}${anim?.choice === TIE ? ' is-tie' : ''}`}>
          <div className="pick-slot" ref={slots[NEW]}>
            <PickCard
              cardRef={cards[NEW]}
              movie={movie}
              badge={rerank ? 'Reranking' : 'Just watched'}
              onPick={() => choose(NEW)}
              hint="←"
              side="left"
              state={anim ? (anim.choice === NEW ? 'win' : anim.choice === TIE ? 'tie' : 'burn') : null}
            />
          </div>
          <span className="duel__vs" aria-hidden="true">vs</span>
          <div className="pick-slot" ref={slots[OPPONENT]}>
            <PickCard
              key={opponent.id}
              cardRef={cards[OPPONENT]}
              movie={opponent}
              onPick={() => choose(OPPONENT)}
              hint="→"
              side="right"
              state={anim ? (anim.choice === OPPONENT ? 'win' : anim.choice === TIE ? 'tie' : 'burn') : 'enter'}
            />
          </div>
        </div>

        <footer className="compare__foot">
          <button type="button" className="ghost" onClick={undo} disabled={anim?.phase === 'hold'}>
            <Icon name="undo" size={16} />
            {history.length > 1 ? 'Undo' : 'Back'}
          </button>
          <button type="button" className="ghost ghost--tie" onClick={() => choose(TIE)} disabled={Boolean(anim)}>
            <Icon name="equal" size={16} />
            It's a tie
            <kbd className="pick__key" aria-hidden="true">↓</kbd>
          </button>
          <span className="compare__keys">Click a poster, or press ← / → (Space for a tie)</span>
        </footer>
      </>
    )
  }

  return (
    <div className={`overlay overlay--solid cine-rank cine-rank--${step}`}>
      <div ref={trapRef} className="compare" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button
          type="button"
          className="dialog__close compare__close"
          onClick={onClose}
          aria-label={done && saveStatus === 'saved' ? 'Close' : 'Close without saving'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
        {body}
      </div>
    </div>
  )
}

// Shown for the moment between the last comparison and the review step, so
// the result screen doesn't flash up and get replaced. A failed save skips
// this and goes straight to the result screen, which has the retry button.
function SavingStep({ titleId }) {
  return (
    <div className="reviewstep">
      <h2 className="compare__title" id={titleId}>Saving your ranking</h2>
      <p className="placed__save" role="status">Saving…</p>
    </div>
  )
}

// Optional review, right after the ranking is saved. Finish saves the text
// (if there is any) and who you watched it with (if that changed), then moves
// on; Skip moves on without saving either. So you can save only tags, only a
// review, both, or neither. Text the content check flags, or a failed save,
// stays on this step with a message so nothing typed is lost; the ranking is
// already saved and is never touched here. When the movie already has a
// review (reranking), it's filled in; clearing the box and pressing Finish
// leaves that review alone (deleting a review is a separate action, on the
// review itself). The same goes for who you watched it with: it's filled in,
// and only saved again if you change it.
//
// @friends in the text become mentions when the review is saved (the database
// does that, only for friends); "Watched with" is a separate explicit tag, so
// mentioning someone doesn't claim you watched it together.
function ReviewStep({ titleId, movie, onDone }) {
  const [text, setText] = useState('')
  const [isSpoiler, setIsSpoiler] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const touched = useRef(false)
  // Watched with: what's saved now (null until loaded) and what's in the field.
  const [savedWith, setSavedWith] = useState(null)
  const [withTags, setWithTags] = useState([])
  const [withError, setWithError] = useState(null)
  const [withTouched, setWithTouched] = useState(false)
  const touchedWith = useRef(false) // the same, read by the load callback below
  // The review as last saved in this step, so pressing Finish again after a
  // later part failed doesn't save it a second time.
  const savedReview = useRef(null)

  // Fill in an existing review, unless they've already started typing. If it
  // can't be loaded the box starts empty and says so, since saving would replace it.
  useEffect(() => {
    let alive = true
    fetchMyReview(movie.id)
      .then((existing) => {
        if (!alive || !existing || touched.current) return
        setText(existing.body)
        setIsSpoiler(existing.isSpoiler)
      })
      .catch(() => {
        if (alive && !touched.current) setError('Couldn’t load your existing review. If you write a new one, it will replace it.')
      })
    return () => { alive = false }
  }, [movie.id])

  // Same for who you watched it with.
  useEffect(() => {
    let alive = true
    fetchWatchedWith(movie.id)
      .then((tags) => {
        if (!alive) return
        setSavedWith(tags)
        setWithTags((current) => (touchedWith.current ? current : tags))
      })
      .catch((e) => {
        if (alive && !touchedWith.current) setWithError(e.message)
      })
    return () => { alive = false }
  }, [movie.id])

  function edit(next) {
    touched.current = true
    setError(null)
    setText(next)
  }

  function editWith(next) {
    touchedWith.current = true
    setWithTouched(true)
    setWithError(null)
    setWithTags(next)
  }

  const sameIds = (a, b) => a.length === b.length && a.every((t) => b.some((u) => u.id === t.id))
  const withChanged = withTouched && !(savedWith && sameIds(withTags, savedWith))

  async function finish() {
    const hasText = Boolean(text.trim())
    if (hasText) {
      const verdict = moderateText(text)
      if (!verdict.ok) {
        setError(verdict.reason)
        return undefined
      }
    }
    if (!hasText && !withChanged) return onDone()
    setBusy(true)
    try {
      const review = { body: text, isSpoiler }
      const last = savedReview.current
      if (hasText && !(last && last.body === review.body && last.isSpoiler === review.isSpoiler)) {
        await saveReview(movie.id, review)
        savedReview.current = review
      }
    } catch (e) {
      setError(e.message)
      setBusy(false)
      return undefined
    }
    try {
      if (withChanged) {
        const saved = await saveWatchedWith(movie.id, withTags.map((t) => t.id))
        setSavedWith(saved)
        setWithTags(saved)
      }
      onDone()
    } catch (e) {
      setWithError(e.message)
      setBusy(false)
    }
    return undefined
  }

  return (
    <div className="reviewstep">
      <span className="cine-poster cine-poster--review">
        <Poster title={movie.title} src={posterUrl(movie, 'w342')} size="md" />
      </span>
      <h2 className="compare__title" id={titleId}>Add a review of {movie.title}?</h2>
      <p className="compare__progress">Optional. Your ranking is already saved.</p>
      <ReviewEditor
        label={`Your review of ${movie.title}`}
        labelHidden
        placeholder="What did you think? Type @ to mention a friend"
        value={text}
        onChange={edit}
        isSpoiler={isSpoiler}
        onSpoilerChange={setIsSpoiler}
        error={error}
        disabled={busy}
        autoFocus
        mentions
      />
      <WatchedWithField value={withTags} onChange={editWith} disabled={busy} error={withError} />
      <div className="reviewstep__actions">
        <button type="button" className="btn btn--light" onClick={onDone} disabled={busy}>Skip</button>
        <button type="button" className="btn btn--accent" onClick={finish} disabled={busy}>
          {busy ? 'Saving…' : 'Finish'}
        </button>
      </div>
    </div>
  )
}

// "How did you feel about it?" One button per category. When reranking, the
// movie's current category is marked so it's easy to keep.
function FeelingStep({ titleId, movie, rerank, current, onPick }) {
  return (
    <div className="feel">
      <span className="cine-poster cine-poster--feel">
        <Poster title={movie.title} src={posterUrl(movie, 'w342')} size="lg" />
      </span>
      <h2 className="compare__title" id={titleId}>How did you feel about {movie.title}?</h2>
      <p className="compare__progress">
        {rerank ? 'Keep your answer, or change it.' : 'Then we\'ll compare it with others you felt the same about.'}
      </p>
      <div className="feel__options">
        {SCORE_CATEGORIES.map((c, i) => (
          <button
            type="button"
            key={c.id}
            className={`feel__btn feel__btn--${c.id}${c.id === current ? ' is-current' : ''}`}
            onClick={() => onPick(c.id)}
            autoFocus={i === 0}
          >
            <img className="cine-icon feel__icon" src={`${ART}/icons/${FEEL_ICONS[c.id]}.png`} alt="" aria-hidden="true" />
            <span className="feel__label">{c.label}</span>
            <span className="feel__range">{c.range}</span>
            {c.id === current && <span className="feel__now">Current</span>}
            <kbd className="pick__key" aria-hidden="true">{i + 1}</kbd>
          </button>
        ))}
      </div>
    </div>
  )
}

function PickCard({ movie, badge, onPick, hint, side, state, cardRef }) {
  return (
    <button
      ref={cardRef}
      type="button"
      className={`pick pick--${side}${state ? ` pick--${state}` : ''}`}
      onClick={onPick}
      aria-label={`I liked ${movie.title} more`}
    >
      {badge && <span className="pick__badge">{badge}</span>}
      <span className="pick__body">
        <Poster title={movie.title} src={posterUrl(movie, 'w342')} size="lg" />
        <span className="pick__title">{movie.title}</span>
        <span className="pick__meta">
          {movie.year}
          <kbd className="pick__key" aria-hidden="true">{hint}</kbd>
        </span>
      </span>
    </button>
  )
}

// Live position change for one row of the result screen, from the canonical
// ranks before this ranking started and after it saved.
const MOVE_LABEL = {
  up: (n) => `Moved up ${n} ${n === 1 ? 'position' : 'positions'}`,
  down: (n) => `Moved down ${n} ${n === 1 ? 'position' : 'positions'}`,
  same: () => 'No change',
  new: () => 'New to your list',
}
function Movement({ before, after }) {
  const move = rankMovement(before, after)
  if (move.kind === 'unavailable') return <span className="placed__move" />
  const label = MOVE_LABEL[move.kind](move.amount)
  return (
    <span className={`placed__move placed__move--${move.kind}`} role="img" aria-label={label} title={label}>
      {move.kind === 'up' && <img src={`${ART}/icons/rank-up-triangle.png`} alt="" aria-hidden="true" />}
      {move.kind === 'down' && <img src={`${ART}/icons/rank-down-triangle.png`} alt="" aria-hidden="true" />}
      <span aria-hidden="true">{move.kind === 'new' ? 'NEW' : move.kind === 'same' ? '–' : move.amount}</span>
    </span>
  )
}

// Result screen: where the movie landed, its score once unlocked, and the
// movies around it for context.
function Placed({ titleId, movie, category, tiers, tied, oldRank, beforeRanks, afterRanks, saveStatus, saveError, onRetry, onRankAnother, onSeeList }) {
  const ranks = tierRanks(tiers)
  const rows = tiers.flatMap((tier, i) => tier.map((m) => ({ movie: m, rank: ranks[i], tier: i })))
  const at = rows.findIndex((r) => r.movie.id === movie.id)
  const { rank, tier } = rows[at]
  const count = rows.length
  const newRow = useRef(null)
  // Scroll the list so the new movie sits in the middle, once it exists.
  useEffect(() => {
    newRow.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [])
  // The rank counts up from the bottom to its final spot.
  const [shown, setShown] = useState(count === 1 ? 1 : rows.length)
  useEffect(() => {
    if (shown <= rank) return undefined
    const step = Math.max(1, Math.round((rows.length - rank) / 18))
    const t = setTimeout(() => setShown((v) => Math.max(rank, v - step)), 40)
    return () => clearTimeout(t)
  }, [shown, rank, rows.length])
  const tiedWith = tiers[tier].filter((m) => m.id !== movie.id)
  const scores = scoreTiers(tiers)
  const toUnlock = moviesUntilScores(count)

  let eyebrow = 'Ranked'
  let text = `${movie.title} is now #${rank} in your list.`
  const label = getCategory(category).label
  const inCategory = tiersInCategory(tiers, category).reduce((n, t) => n + t.length, 0)
  if (count === 1) {
    eyebrow = 'First movie added'
    text = `${movie.title} starts your list. Add another and SceneIt will ask you to compare them.`
  } else if (inCategory === 1 && oldRank === null) {
    eyebrow = label
    text = `${movie.title} is your first “${label}” movie, so there was nothing to compare it with.`
  } else if (tied) {
    eyebrow = 'Tied'
    text = `${movie.title} shares #${rank} with ${tiedWith.map((m) => m.title).join(', ')}.`
  } else if (oldRank !== null) {
    eyebrow = 'Reranked'
    text = oldRank === rank ? `${movie.title} stays at #${rank}.` : `${movie.title} moved from #${oldRank} to #${rank}.`
  }

  return (
    <div className="placed">
      <p className="placed__eyebrow">{eyebrow}</p>
      <h2 className="placed__rank" id={titleId}>
        #{shown}
        <span> of {count}</span>
      </h2>
      <p className="placed__text">{text}</p>
      {scores ? (
        <p className="placed__score">
          Score <strong>{scores.get(movie.id).toFixed(1)}</strong>
        </p>
      ) : (
        <p className="placed__unlock">
          Rank {toUnlock} more {toUnlock === 1 ? 'movie' : 'movies'} to unlock scores
        </p>
      )}

      <ol className="placed__list placed__list--scroll" aria-label="Your ranked list">
        {rows.map((r) => (
          <li key={r.movie.id} ref={r.movie.id === movie.id ? newRow : undefined} className={r.movie.id === movie.id ? 'is-new' : undefined}>
            <span className="placed__num">{r.rank}</span>
            <Poster title={r.movie.title} src={posterUrl(r.movie, 'w154')} size="sm" />
            <span className="placed__name">{r.movie.title}</span>
            {saveStatus === 'saved' && (
              <Movement before={beforeRanks.get(r.movie.id)} after={afterRanks ? afterRanks.get(r.movie.id) : r.rank} />
            )}
            {scores && <span className="placed__val">{scores.get(r.movie.id).toFixed(1)}</span>}
          </li>
        ))}
      </ol>
      <p className="placed__scrollhint">Scroll to see the rest of your list</p>

      {saveStatus === 'saving' && (
        <p className="placed__save" role="status">Saving…</p>
      )}
      {saveStatus === 'failed' && (
        <div className="notice notice--error" role="alert">
          <span>{saveError || "Couldn't save your ranking. Check your connection and try again."}</span>
          {/session has expired/i.test(saveError ?? '') ? (
            <button type="button" className="btn btn--sm" onClick={() => { window.location.hash = '/login' }} autoFocus>Log in</button>
          ) : (
            <button type="button" className="btn btn--sm" onClick={onRetry} autoFocus>Try again</button>
          )}
        </div>
      )}

      <div className="placed__actions">
        {onRankAnother ? (
          <>
            <button type="button" className="btn btn--light" onClick={onSeeList} disabled={saveStatus !== 'saved'}>
              See my list
            </button>
            <button type="button" className="btn btn--accent" onClick={onRankAnother} disabled={saveStatus !== 'saved'} autoFocus>
              <Icon name="swords" size={16} />
              Rank another
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--accent" onClick={onSeeList} disabled={saveStatus !== 'saved'} autoFocus>
            Done
          </button>
        )}
      </div>

    </div>
  )
}
