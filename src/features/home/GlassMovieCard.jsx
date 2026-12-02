import { useRef, useState } from 'react'
import { PlayGlyph } from '../../components/TrailerPlayer.jsx'
import { imageUrl, posterUrl } from '../../lib/localStore.js'
import { useOnScreenWithoutHover, useTrailerLookup, useTrailerPlayer } from '../../lib/useTrailer.js'

// A homepage card in the cinematic rows: the movie still behind a sheet of
// glass (sheen bands, pale rim), title and year over a dark fade, and a faint
// mirrored reflection on the floor below. The slot keeps a fixed size; only
// the inner `.ch-tilt` is transformed (by `--d` from useCurvedRail), so the
// curve never changes scrolling or layout. Same props and states as MovieCard.
//
// Trailer preview: hovering or focusing the card looks up its trailer (no
// autoplay); if it has one, a round play button appears over the artwork. The
// play button is a sibling of the card button, not inside it: the card still
// opens the details, play opens the trailer player over the row. On touch
// screens the play button shows once the card is on screen.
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
  const tiltRef = useRef(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const onScreen = useOnScreenWithoutHover(tiltRef, player.enabled)
  const lookup = useTrailerLookup(player.enabled ? movie.tmdb_id ?? null : null, hovered || focused || onScreen)
  const trailer = player.enabled && lookup.status === 'ready' ? lookup.trailer : null

  return (
    <div className="ch-slot">
      <div
        className="ch-tilt"
        ref={tiltRef}
        onPointerEnter={(e) => e.pointerType !== 'touch' && setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
      >
        <button
          type="button"
          className={`card ch-card${wide ? '' : ' card--poster'}${state === 'loading' && src ? ' is-loading' : ''}`}
          onClick={() => onOpen(movie.id)}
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
        {trailer && (
          <button
            type="button"
            className="ch-play"
            onClick={(e) => {
              e.stopPropagation()
              player.open({ movie, trailer, anchor: tiltRef.current, returnFocus: e.currentTarget })
            }}
            aria-label={`Play trailer: ${movie.title}`}
            title="Play trailer"
          >
            <PlayGlyph />
          </button>
        )}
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
