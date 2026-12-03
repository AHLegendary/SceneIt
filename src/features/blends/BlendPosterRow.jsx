import ListingTrailer from '../../components/ListingTrailer.jsx'
import { useEffect, useRef, useState } from 'react'
import Icon from '../../components/Icon.jsx'
import { posterUrl } from '../../lib/localStore.js'
import { KitIcon } from './BlendParts.jsx'
import { blendRecLabel } from './blendRecs.js'

export default function BlendPosterRow({ title, subtitle, icon, items, members, onOpen }) {
  const railRef = useRef(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)

  useEffect(() => {
    const rail = railRef.current
    function updateArrows() {
      setCanPrev(rail.scrollLeft > 2)
      setCanNext(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2)
    }

    updateArrows()
    rail.addEventListener('scroll', updateArrows, { passive: true })
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(updateArrows) : null
    observer?.observe(rail)
    window.addEventListener('resize', updateArrows)
    return () => {
      rail.removeEventListener('scroll', updateArrows)
      observer?.disconnect()
      window.removeEventListener('resize', updateArrows)
    }
  }, [items.length])

  function scrollByPage(direction) {
    const rail = railRef.current
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    rail.scrollBy({
      left: direction * Math.max(240, rail.clientWidth * 0.8),
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
  }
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
      <div className="mb-stage">
        <div className="mb-rail" ref={railRef}>
          {items.map((rec) => (
            <PosterCard key={rec.movie.id} rec={rec} label={blendRecLabel(rec, members)} onOpen={onOpen} />
          ))}
        </div>
        <button
          type="button"
          className="mb-arrow mb-arrow--prev"
          onClick={() => scrollByPage(-1)}
          aria-label={`Scroll ${title} left`}
          disabled={!canPrev}
        >
          <Icon name="chevron" size={22} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="mb-arrow mb-arrow--next"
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
    <button type="button" className="mb-poster" onClick={() => onOpen(movie.id)}>
      <span className="mb-poster__frame">
        {src && !failed && (
          <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
        )}
        <ListingTrailer tmdbId={movie.tmdb_id} />
      </span>
      <span className="mb-poster__title">{movie.title}</span>
      <span className="mb-poster__meta">{label}</span>
    </button>
  )
}
