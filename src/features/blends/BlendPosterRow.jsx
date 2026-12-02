import { useState } from 'react'
import Icon from '../../components/Icon.jsx'
import { posterUrl } from '../../lib/localStore.js'
import useCurvedRail from '../home/useCurvedRail.js'
import { KitIcon } from './BlendParts.jsx'
import { blendRecLabel } from './blendRecs.js'

// A curved glass row of posters on a blend's page. Same approach as the Home
// rows (src/features/home): useCurvedRail writes each slot's distance from
// the middle as --d and the .ch-* classes give native scrolling, snapping,
// edge fades, the lit floor and the arrows; movieBlend.css only sizes the
// slots for posters and deepens the curve. Order is the recommendation order.
export default function BlendPosterRow({ title, subtitle, icon, items, members, onOpen }) {
  const { railRef, canPrev, canNext, scrollByPage } = useCurvedRail(items.length)
  return (
    <section className="mb-row" aria-label={title}>
      <header className="mb-row__head">
        {icon === 'heart' ? (
          <Icon name="heartFill" size={38} className="mb-row__icon" />
        ) : (
          <KitIcon name={icon} size={38} className="mb-row__icon" filled />
        )}
        <span>
          <h2 className="mb-row__title">{title}</h2>
          {subtitle && <p className="mb-row__sub">{subtitle}</p>}
        </span>
      </header>
      <div className="ch-stage mb-stage">
        <div className="ch-rail mb-rail" ref={railRef}>
          {items.map((rec) => (
            <PosterCard key={rec.movie.id} rec={rec} label={blendRecLabel(rec, members)} onOpen={onOpen} />
          ))}
        </div>
        <span className="ch-floor mb-floor" aria-hidden="true" />
        <button
          type="button"
          className="ch-arrow ch-arrow--prev mb-arrow"
          onClick={() => scrollByPage(-1)}
          aria-label={`Scroll ${title} left`}
          disabled={!canPrev}
        >
          <Icon name="chevron" size={22} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="ch-arrow ch-arrow--next mb-arrow"
          onClick={() => scrollByPage(1)}
          aria-label={`Scroll ${title} right`}
          disabled={!canNext}
        >
          <Icon name="chevron" size={22} strokeWidth={2.2} />
        </button>
      </div>
    </section>
  )
}

function PosterCard({ rec, label, onOpen }) {
  const { movie } = rec
  const src = posterUrl(movie, 'w342')
  const [failed, setFailed] = useState(false)
  return (
    <div className="ch-slot mb-slot">
      <div className="ch-tilt">
        <button type="button" className="mb-poster" onClick={() => onOpen(movie.id)}>
          <span className="mb-poster__frame">
            {src && !failed ? (
              <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
            ) : (
              <span className="mb-poster__blank" aria-hidden="true" />
            )}
            <span className="mb-poster__glass" aria-hidden="true" />
          </span>
          <span className="mb-poster__title">{movie.title}</span>
          <span className="mb-poster__meta">{label}</span>
        </button>
      </div>
    </div>
  )
}
