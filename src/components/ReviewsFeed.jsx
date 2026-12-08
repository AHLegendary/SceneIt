import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { SearchField } from './CommunitySearch.jsx'
import FeedReviewCard from './FeedReviewCard.jsx'
import Icon from './Icon.jsx'
import Segmented from './Segmented.jsx'
import { setReviewLike } from '../lib/likes.js'
import { useNavMemory } from '../lib/navMemory.js'
import { FEED_MAX, FEED_PAGE, fetchReviewFeed } from '../lib/reviewFeed.js'
import { rememberReturn } from '../lib/returnTo.js'
import { reviewHref, userHref } from '../lib/route.js'
import { useNearBottom } from '../lib/useNearBottom.js'

const SCOPE_OPTIONS = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'friends', label: 'Friends' },
]
const SORT_OPTIONS = [
  { id: 'recent', label: 'Recent' },
  { id: 'discussed', label: 'Most Discussed' },
]
// How long typing must pause before the search is sent.
const SEARCH_DELAY = 300

const EMPTY_TEXT = {
  everyone: 'No reviews yet. Rank a movie and write the first one.',
  friends: 'No reviews from your friends yet. Switch to Everyone, or add some friends.',
}

// The Community page's Reviews tab: one column of review cards from the whole
// community, or just your friends, newest or most discussed first, optionally
// narrowed by a search for a movie title or a reviewer's username (searched in
// the database, across every review; never the review text).
// Only people whose profile you may see appear (the database decides), and
// only reviews, so every card has text. It grows as you scroll, 20 at a time.
//
// Logged out you see public profiles' reviews and there is no Friends filter.
// After Back (see lib/navMemory.js) the filters and the loaded cards come back
// as you left them, and the list is quietly reloaded so counts are fresh.
export default function ReviewsFeed({ account, onOpen }) {
  const viewerId = account.user?.id ?? null
  const signedIn = account.status === 'ready'
  const accountLoading = account.status === 'loading'
  const { recalled, save } = useNavMemory('community-reviews')
  const [scope, setScope] = useState(recalled?.scope ?? 'everyone')
  const [sort, setSort] = useState(recalled?.sort ?? 'recent')
  // What's typed, and the search actually sent (after a short pause).
  const [typed, setTyped] = useState(recalled?.query ?? '')
  const [query, setQuery] = useState(recalled?.query ?? '')
  useEffect(() => {
    const id = setTimeout(() => setQuery(typed.trim()), SEARCH_DELAY)
    return () => clearTimeout(id)
  }, [typed])
  // The loaded pages: { key, items, nextOffset, hasMore }. `key` says which filters (and
  // which viewer) they are for, so a change shows "Loading" instead of the
  // previous list.
  const [feed, setFeed] = useState(recalled?.feed ?? null)
  const [firstError, setFirstError] = useState(null) // { key, message }
  const [more, setMore] = useState({ key: null, status: 'idle', message: null })
  const [attempt, setAttempt] = useState(0) // bumped by "Try again"
  const feedRef = useRef(feed)
  useEffect(() => {
    feedRef.current = feed
  })

  // Logged out there is only "Everyone".
  const activeScope = signedIn ? scope : 'everyone'
  const key = `${activeScope}|${sort}|${viewerId}|${attempt}|${query}`
  const loaded = feed?.key === key ? feed : null

  // Hold the state for Back.
  useEffect(() => {
    save({ scope, sort, feed, query })
  }, [save, scope, sort, feed, query])

  // The first page. Waits for the login check: what you may see depends on it.
  // When the same list is already on screen (restored after Back), it asks for
  // as many reviews as are showing instead, to refresh them in place.
  useEffect(() => {
    if (accountLoading) return undefined
    let current = true
    const cached = feedRef.current?.key === key ? feedRef.current : null
    const limit = cached ? Math.min(Math.max(cached.nextOffset, FEED_PAGE), FEED_MAX) : FEED_PAGE
    fetchReviewFeed({ scope: activeScope, sort, limit, offset: 0, query }).then(
      ({ items, count }) => {
        if (!current) return
        setFeed({ key, items, nextOffset: count, hasMore: count >= limit })
        setFirstError(null)
      },
      (error) => current && setFirstError({ key, message: error.message }),
    )
    return () => {
      current = false
    }
  }, [key, accountLoading, activeScope, sort, query])

  const moreRequest = useRef(null)
  const loadMore = useCallback(() => {
    const showing = feedRef.current
    if (!showing || showing.key !== key || !showing.hasMore || moreRequest.current?.key === key) return
    const request = { key }
    moreRequest.current = request
    setMore({ key, status: 'loading', message: null })
    fetchReviewFeed({ scope: activeScope, sort, limit: FEED_PAGE, offset: showing.nextOffset, query }).then(
      ({ items, count }) => {
        if (moreRequest.current !== request) return
        moreRequest.current = null
        // Ignore the answer if the filters changed while it was on its way.
        setFeed((previous) => {
          if (!previous || previous.key !== key) return previous
          const seen = new Set(previous.items.map((item) => item.review.id))
          return {
            ...previous,
            items: [...previous.items, ...items.filter((item) => !seen.has(item.review.id))],
            nextOffset: showing.nextOffset + count,
            hasMore: count >= FEED_PAGE,
          }
        })
        setMore({ key, status: 'idle', message: null })
      },
      (error) => {
        if (moreRequest.current !== request) return
        moreRequest.current = null
        setMore({ key, status: 'error', message: error.message })
      },
    )
  }, [key, activeScope, sort, query])

  const moreStatus = more.key === key ? more.status : 'idle'
  const sentinel = useNearBottom(loadMore, Boolean(loaded?.hasMore) && moreStatus === 'idle', loaded?.nextOffset ?? 0)

  // A like changes one card; keep the loaded list in step so Back restores it.
  const rememberLike = useCallback((reviewId, likes) => {
    setFeed((previous) => previous && {
      ...previous,
      items: previous.items.map((item) => (item.review.id === reviewId ? { ...item, likes } : item)),
    })
  }, [])
  const toLogin = () => {
    rememberReturn({ hash: window.location.hash })
    window.location.hash = '/login'
  }

  let body
  if (loaded) {
    body = loaded.items.length === 0 ? (
      <div className="cm-empty" role="status">
        {query ? (
          <>
            <p>No reviews match “{query}”.</p>
            <button type="button" className="cm-linkbtn" onClick={() => { setTyped(''); setQuery('') }}>Clear search</button>
          </>
        ) : (
          <p>{EMPTY_TEXT[activeScope]}</p>
        )}
      </div>
    ) : (
      <ul className="cm-feed" aria-label={query ? `Reviews matching ${query}` : 'Reviews'}>
        {loaded.items.map(({ review, author, movie, score, likes }) => (
          <li key={review.id}>
            <FeedReviewCard
              movie={movie}
              score={score}
              review={review}
              likes={likes}
              author={{ id: author.id, username: author.username, href: author.id === viewerId ? '#/profile' : userHref(author.username) }}
              onOpenMovie={onOpen}
              commentsHref={reviewHref(author.username, review.id)}
              onLike={async (liked) => {
                const saved = await setReviewLike(review.id, liked)
                rememberLike(review.id, { count: saved.count, mine: saved.liked })
                return saved
              }}
              onLogin={signedIn ? null : toLogin}
            />
          </li>
        ))}
      </ul>
    )
  } else if (firstError?.key === key) {
    body = (
      <div className="profile__alert" role="alert">
        {firstError.message}{' '}
        <button type="button" className="profile__link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </div>
    )
  } else {
    body = <p className="cm-muted" role="status">{query ? 'Searching reviews…' : 'Loading reviews…'}</p>
  }

  return (
    <section className="page feed cm-page cm-reviews">
      <header className="cm-head">
        <h1 className="cm-title"><Icon name="community" size={40} strokeWidth={2} />Reviews</h1>
        <p className="cm-sub">What the SceneIt community is saying about the movies they rank.</p>
      </header>

      <div className="cm-toolbar">
        <Segmented label="Sort reviews by" options={SORT_OPTIONS} value={sort} onChange={setSort} />
        <div className="cm-toolbar__end">
          {signedIn && <AudienceSelect value={scope} onChange={setScope} />}
          <SearchField
            value={typed}
            onChange={setTyped}
            onClear={() => { setTyped(''); setQuery('') }}
            placeholder="Search reviews..."
            label="Search reviews by movie title or username"
          />
        </div>
      </div>

      {body}

      {moreStatus === 'loading' && <p className="uprofile__muted">Loading more…</p>}
      {moreStatus === 'error' && (
        <div className="notice notice--error" role="alert">
          <span>{more.message}</span>
          <button type="button" className="row__btn" onClick={loadMore}>Try again</button>
        </div>
      )}
      {loaded?.hasMore && <div ref={sentinel} className="recent__more" aria-hidden="true" />}
    </section>
  )
}

// Everyone / Friends, as a pill-shaped dropdown (a real <select>, so keyboard
// and screen readers work as usual), with the people icon and a chevron.
function AudienceSelect({ value, onChange }) {
  const id = useId()
  return (
    <label className="cm-select" htmlFor={id}>
      <Icon name="users" size={20} />
      <span className="sr-only">Show reviews from</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {SCOPE_OPTIONS.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
      </select>
      <Icon name="chevronDown" size={18} className="cm-select__chevron" />
    </label>
  )
}
