import { useEffect } from 'react'
import { useTrailerPlayer } from '../lib/useTrailer.js'
import useHoverTrailer from '../features/home/useHoverTrailer.js'

// Place inside a listing's artwork slot. The surrounding movie button stays
// the hover target so scrolling across its text or artwork is one gesture.
export default function ListingTrailer({ tmdbId }) {
  const { enabled } = useTrailerPlayer()
  const { hostRef, enter, stop } = useHoverTrailer(enabled ? tmdbId : null)

  useEffect(() => {
    const target = hostRef.current?.closest('button, .row--link')
    if (!target || !enabled || !tmdbId) return undefined
    target.addEventListener('pointerenter', enter)
    target.addEventListener('pointerleave', stop)
    target.addEventListener('pointercancel', stop)
    target.addEventListener('click', stop)
    return () => {
      target.removeEventListener('pointerenter', enter)
      target.removeEventListener('pointerleave', stop)
      target.removeEventListener('pointercancel', stop)
      target.removeEventListener('click', stop)
    }
    // The handlers read the same refs for the lifetime of this movie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tmdbId, enabled])

  return <span ref={hostRef} className="ch-trailer-preview" aria-hidden="true" inert />
}
