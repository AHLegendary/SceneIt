import { Children } from 'react'
import Icon from '../../components/Icon.jsx'
import { usePrefetchTrailersWhenVisible, useTrailerPlayer } from '../../lib/useTrailer.js'
import { GlassSkeleton } from './GlassMovieCard.jsx'
import useCurvedRail from './useCurvedRail.js'

// A homepage row in the cinematic style: title, optional "See all", then a
// curved rail of GlassMovieCards standing on a lit floor. Same props and
// states as MovieRow (loading skeletons, error with retry, empty message), so
// the homepage logic around it is unchanged.
export default function CurvedMovieCarousel({ title, icon, meta, seeAll, onSeeAll, status, error, onRetry, empty, children, skeletons = 8 }) {
  return (
    <section className="row-section ch-row" aria-label={title}>
      <header className="row-head ch-row__head">
        <h2 className="row-title ch-row__title">
          {icon && <Icon name={icon} size={30} strokeWidth={1.8} className="row-title__icon" />}
          <span>{title}</span>
        </h2>
        {meta && <div className="row-meta">{meta}</div>}
        {seeAll && onSeeAll && (
          <button type="button" className="row-more ch-row__more" onClick={onSeeAll}>
            {seeAll === true ? 'See All' : seeAll}
            <Icon name="arrow" size={20} strokeWidth={1.8} />
          </button>
        )}
      </header>

      {status === 'error' ? (
        <div className="notice notice--error row-notice" role="alert">
          <span>{error}</span>
          {onRetry && (
            <button type="button" className="btn btn--sm" onClick={onRetry}>Try again</button>
          )}
        </div>
      ) : status === 'loading' ? (
        <div className="ch-stage">
          <div className="ch-rail" aria-busy="true">
            {Array.from({ length: skeletons }, (_, i) => <GlassSkeleton key={i} />)}
          </div>
          <span className="ch-floor" aria-hidden="true" />
        </div>
      ) : empty ? (
        <div className="row-empty">{empty}</div>
      ) : (
        <CurvedRail label={title}>{children}</CurvedRail>
      )}
    </section>
  )
}

function CurvedRail({ label, children }) {
  const count = Children.count(children)
  const { railRef, canPrev, canNext, scrollByPage } = useCurvedRail(count)
  // Trailer availability for the whole row in one request once it's on screen.
  const tmdbIds = Children.toArray(children).map((child) => child.props?.movie?.tmdb_id ?? null)
  usePrefetchTrailersWhenVisible(railRef, tmdbIds, useTrailerPlayer().enabled)
  return (
    <div className="ch-stage">
      <div className="ch-rail" ref={railRef}>
        {children}
      </div>
      <span className="ch-floor" aria-hidden="true" />
      <button
        type="button"
        className="ch-arrow ch-arrow--prev"
        onClick={() => scrollByPage(-1)}
        aria-label={`Scroll ${label} left`}
        disabled={!canPrev}
      >
        <Icon name="chevron" size={22} strokeWidth={2.2} />
      </button>
      <button
        type="button"
        className="ch-arrow ch-arrow--next"
        onClick={() => scrollByPage(1)}
        aria-label={`Scroll ${label} right`}
        disabled={!canNext}
      >
        <Icon name="chevron" size={22} strokeWidth={2.2} />
      </button>
    </div>
  )
}
