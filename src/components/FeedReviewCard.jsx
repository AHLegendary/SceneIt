import { useLayoutEffect, useRef, useState } from 'react'
import Avatar from './Avatar.jsx'
import Icon from './Icon.jsx'
import LikeButton from './LikeButton.jsx'
import ListingTrailer from './ListingTrailer.jsx'
import MentionText from './MentionText.jsx'
import { posterUrl } from '../lib/localStore.js'
import { timeAgo } from '../lib/timeAgo.js'

// One review in the Community feed, laid out like the approved design: poster
// on the left; the reviewer, when, the movie and year, the review, then the
// heart and comment counts; the reviewer's score in a capsule at the top right.
//
//   movie, score, review   as from the feed (score null while it's locked)
//   likes                  { count, mine }
//   author                 { id, username, href }
//   onOpenMovie(id)        poster and title open the movie
//   commentsHref           the review's discussion page
//   onLike(liked)          saves a like; returns { liked, count }
//   onLogin                set when logged out: the heart asks you to log in
//
// A spoiler stays hidden until "Spoiler: click to show" is clicked. Until
// then the real text isn't in the page at all (a placeholder is blurred
// instead), so screen readers, tooltips and find-in-page can't give it away.
export default function FeedReviewCard({ movie, score, review, likes, author, onOpenMovie, commentsHref, onLike, onLogin }) {
  const [revealed, setRevealed] = useState(false)
  const hidden = review.isSpoiler && !revealed
  const count = review.commentCount ?? 0
  const src = posterUrl(movie, 'w342')

  return (
    <article className="cm-card" aria-label={`${author.username}'s review of ${movie.title}`}>
      <button type="button" className="cm-card__poster" onClick={() => onOpenMovie?.(movie.id)} aria-label={`Open ${movie.title}`}>
        <PosterImage title={movie.title} src={src} />
        <ListingTrailer tmdbId={movie.tmdb_id} />
      </button>

      <div className="cm-card__main">
        <p className="cm-card__meta">
          <a className="cm-card__author" href={author.href}>
            <Avatar userId={author.id} username={author.username} size={26} />
            <span>{author.username}</span>
          </a>
          {review.createdAt && (
            <>
              <span className="cm-card__dot" aria-hidden="true">·</span>
              <time dateTime={review.createdAt}>{timeAgo(review.createdAt)}</time>
            </>
          )}
        </p>

        <h2 className="cm-card__title">
          <button type="button" onClick={() => onOpenMovie?.(movie.id)}>{movie.title}</button>
          {movie.year ? <span className="cm-card__year"> ({movie.year})</span> : null}
        </h2>

        {hidden ? (
          <button type="button" className="cm-spoiler" onClick={() => setRevealed(true)}>
            <span className="cm-spoiler__decoy" aria-hidden="true">This review contains details about the movie that have been hidden</span>
            <span className="cm-spoiler__label">
              <Icon name="eyeOff" size={24} />
              Spoiler: click to show
            </span>
          </button>
        ) : (
          <ReviewText reviewId={review.id} text={review.body} spoiler={review.isSpoiler} />
        )}

        <div className="cm-card__actions">
          <LikeButton likes={likes} onSave={onLike} onLogin={onLogin} label={`${author.username}'s review of ${movie.title}`} />
          <a className="cm-card__comments" href={commentsHref} aria-label={`${count} ${count === 1 ? 'comment' : 'comments'}. Open the discussion`}>
            <Icon name="comment" size={22} />
            <span aria-hidden="true">{count.toLocaleString()}</span>
          </a>
        </div>
      </div>

      {score != null && (
        <span className="cm-score cm-card__score" aria-label={`Score ${score.toFixed(1)}`}>{score.toFixed(1)}</span>
      )}
    </article>
  )
}

// The poster, or a tinted card with the title when there is no image.
function PosterImage({ title, src }) {
  const [failed, setFailed] = useState(false)
  if (src && !failed) {
    return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
  }
  return <span className="cm-card__blank">{title}</span>
}

// Review text cut to three lines, with Show more when (and only when) it's
// actually cut off. A revealed spoiler keeps a small "Spoiler" tag.
function ReviewText({ reviewId, text, spoiler }) {
  const ref = useRef(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || expanded) return undefined
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, expanded])

  return (
    <div className="cm-card__body">
      {spoiler && <span className="cm-card__tag">Spoiler</span>}
      <p ref={ref} className={`cm-card__text${expanded ? '' : ' is-clamped'}`}><MentionText kind="review" id={reviewId} text={text} /></p>
      {(overflowing || expanded) && (
        <button type="button" className="cm-linkbtn" onClick={() => setExpanded((open) => !open)} aria-expanded={expanded}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}
