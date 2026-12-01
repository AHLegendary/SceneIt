import { imageUrl } from '../../lib/localStore.js'

// The outline of the curved glass screen, in the screen's own 0..1 box
// (stretched to whatever size the screen is). The same shape is the mask in
// public/home/hero-mask.svg.
export const HERO_PATH =
  'M .039 .02 C .24 .15 .61 .19 .955 .01 Q .98 0 .982 .08 L .999 .91 Q 1 .99 .974 .99 C .65 .86 .31 .85 .025 .98 Q .002 .99 .005 .90 L .021 .09 Q .022 .02 .039 .02 Z'

// One still backdrop of the #1 trending movie on a curved glass screen.
// Static on purpose: no rotation, timers or pagination. It acts (opens
// details) instead of cycling. Until trending loads it shows the empty
// screen so the page doesn't jump.
export default function CurvedHero({ movie, live, onOpen }) {
  if (!movie) {
    return (
      <div className="ch-hero ch-hero--empty" aria-hidden="true">
        <div className="ch-hero__screen" />
        <HeroFrame />
      </div>
    )
  }
  const meta = [movie.year, movie.genres?.slice(0, 2).join(' · ')].filter(Boolean).join(' · ')
  return (
    <section className="ch-hero" aria-label="Trending spotlight">
      <div className="ch-hero__screen">
        <img className="ch-hero__img" src={imageUrl(movie.backdrop_path, 'w1280')} alt="" decoding="async" />
        <span className="ch-hero__shade" />
        <span className="ch-hero__sheen" />
      </div>
      <HeroFrame />
      <div className="ch-hero__content">
        <p className="ch-hero__eyebrow">{live ? '#1 Trending Now' : 'Popular on SceneIt'}</p>
        <h2 className="ch-hero__title">{movie.title}</h2>
        {meta && <p className="ch-hero__meta">{meta}</p>}
        <button type="button" className="ch-hero__cta" onClick={() => onOpen(movie.id)}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d="M7.5 5.2v13.6L18.6 12z" />
          </svg>
          View Details
        </button>
      </div>
    </section>
  )
}

// The frame, plus the light the screen throws on the floor below it.
function HeroFrame() {
  return (
    <>
      <img className="ch-hero__light" src={`${import.meta.env.BASE_URL}home/hero-light.png`} alt="" aria-hidden="true" decoding="async" />
      <FrameLines />
    </>
  )
}

function FrameLines() {
  return (
    <svg className="ch-hero__frame" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path className="ch-hero__glow" d={HERO_PATH} />
      <path className="ch-hero__edge" d={HERO_PATH} />
    </svg>
  )
}
