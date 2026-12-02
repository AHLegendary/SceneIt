import './cineLibrary.css'

// Supplied artwork for the library pages (Watchlist, Profile, My List). The
// files live in public/sceneit-art/ and are used as-is: never redrawn.
const ART_ROOT = '/sceneit-art'

// One decorative page plate behind live content. The plate is a background
// image on an aria-hidden layer pinned to the top of the page at viewport
// height, so long lists scroll over plain navy instead of stretching the art.
// When the window is narrower than the plate (so `cover` crops its sides),
// the kit's own left/right edge crops of the same plate sit at the edges,
// feathered into it, so the curtains/popcorn stay in view.
//   art  'watchlist' | 'profile' | 'my-list'  (picks the plate in cineLibrary.css)
export function CineStage({ art, className = '', children }) {
  return (
    <div className={`cine-stage ${className}`.trim()} data-art={art}>
      <div className="cine-stage__art" aria-hidden="true">
        <span className="cine-stage__edge cine-stage__edge--left" />
        <span className="cine-stage__edge cine-stage__edge--right" />
      </div>
      {children}
    </div>
  )
}

// A decorative icon from the kit (bookmark, clapper, tick marks...). Purely
// visual: the text next to it carries the meaning, so it's hidden from
// assistive tech. `size` is the rendered height in CSS px; width follows the
// file's own aspect ratio.
export function ArtIcon({ name, size = 28, className = '' }) {
  return (
    <img
      className={`cine-icon ${className}`.trim()}
      src={`${ART_ROOT}/icons/${name}.png`}
      alt=""
      aria-hidden="true"
      draggable="false"
      style={{ height: size }}
    />
  )
}
