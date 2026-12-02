import { useState } from 'react'
import { imageUrl, posterUrl } from '../../lib/localStore.js'
import { useTrailerPlayer } from '../../lib/useTrailer.js'
import useHoverTrailer from './useHoverTrailer.js'

// A homepage card in the cinematic rows: the movie still behind a sheet of
// glass (sheen bands, pale rim), title and year over a dark fade, and a faint
// mirrored reflection on the floor below. The slot keeps a fixed size; only
// the inner `.ch-tilt` is transformed (by `--d` from useCurvedRail), so the
// curve never changes scrolling or layout. Same props and states as MovieCard.
//
// `action` (optional) is a control laid over the card's top-right corner, such
// as the upcoming bookmark. It sits beside the card's button, not inside it,
// so it never opens the movie. `label` (optional) replaces the card's
// accessible name.
export default function GlassMovieCard({ movie, onOpen, rank, caption, badge, ranked = false, action = null, label }) {
  const [state, setState] = useState('loading') // 'loading' | 'ready' | 'failed'
  const wide = imageUrl(movie.backdrop_path, 'w500')
  const src = wide || posterUrl(movie, 'w342')
  const showImage = src && state !== 'failed'
  const player = useTrailerPlayer()
  const { hostRef, enter, stop } = useHoverTrailer(player.enabled ? movie.tmdb_id : null)

  return (
    <div className="ch-slot">
      <div className="ch-tilt">
        <button
          type="button"
          className={`card ch-card${wide ? '' : ' card--poster'}${state === 'loading' && src ? ' is-loading' : ''}`}
          onPointerEnter={enter}
          onPointerLeave={stop}
          onPointerCancel={stop}
          onClick={() => {
            stop()
            onOpen(movie.id)
          }}
          aria-label={label ?? `${movie.title}${movie.year ? ` (${movie.year})` : ''}`}
        >
          {showImage ? (
            <img
              className="card__img"
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={() => setState('ready')}
              onError={() => setState('failed')}
            />
          ) : (
            <span className="card__blank" aria-hidden="true" />
          )}
          <span ref={hostRef} className="ch-trailer-preview" aria-hidden="true" inert />
          <span className="card__scrim" aria-hidden="true" />
          <span className="ch-card__glass" aria-hidden="true" />
          {rank !== undefined && <span className="card__rank" aria-hidden="true">{rank}</span>}
          {badge && <span className="card__badge">{badge}</span>}
          {ranked && <span className="card__ranked" title="In your list">✓</span>}
          <span className="card__text">
            <span className="card__title">{movie.title}</span>
            {caption ? (
              <span className="card__caption">{caption}</span>
            ) : (
              movie.year && <span className="card__caption">{movie.year}</span>
            )}
          </span>
        </button>
        {action}
        {showImage && state === 'ready' && (
          <span className="ch-reflection" aria-hidden="true">
            <img src={src} alt="" decoding="async" />
          </span>
        )}
      </div>
    </div>
  )
}

// Placeholder slot while a row loads.
export function GlassSkeleton() {
  return (
    <div className="ch-slot" aria-hidden="true">
      <div className="ch-tilt">
        <span className="card ch-card card--skeleton" />
      </div>
    </div>
  )
}
