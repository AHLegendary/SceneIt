import { createContext, useContext, useEffect, useState } from 'react'
import { getTrailer, peekTrailer, prefetchTrailers } from './trailers.js'

// Hooks for trailers. The player itself is components/TrailerPlayer.jsx.

export const TrailerContext = createContext({ open: () => {}, close: () => {}, enabled: false })

export function useTrailerPlayer() {
  return useContext(TrailerContext)
}

// Looks up a movie's trailer while `active` (hover, focus, or on screen for
// touch), after a short pause so passing over a row doesn't ask for every
// card. Leaving before the lookup goes out cancels it. Returns
// { status: 'unknown' | 'loading' | 'ready' | 'none' | 'failed', trailer }.
const INTENT_MS = 120

export function useTrailerLookup(tmdbId, active) {
  const [state, setState] = useState(() => fromCache(tmdbId))
  const current = state.id === tmdbId && state.status !== 'unknown' ? state : fromCache(tmdbId)

  useEffect(() => {
    if (!active || !tmdbId || current.status === 'ready' || current.status === 'none') return undefined
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setState({ id: tmdbId, status: 'loading', trailer: null })
      getTrailer(tmdbId, { signal: controller.signal }).then(
        (trailer) => setState({ id: tmdbId, status: trailer ? 'ready' : 'none', trailer }),
        (error) => {
          if (error?.name === 'AbortError') setState((s) => (s.id === tmdbId && s.status === 'loading' ? { id: tmdbId, status: 'unknown', trailer: null } : s))
          else setState({ id: tmdbId, status: 'failed', trailer: null })
        },
      )
    }, INTENT_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
    // current.status is read on purpose only when active/id change: a failed
    // lookup is retried the next time the card is hovered or focused.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tmdbId, active])

  return current
}

function fromCache(tmdbId) {
  const known = tmdbId ? peekTrailer(tmdbId) : undefined
  if (known === undefined) return { id: tmdbId, status: 'unknown', trailer: null }
  return { id: tmdbId, status: known ? 'ready' : 'none', trailer: known }
}

// On touch screens (no hover) the play control can't wait for a hover, so a
// card asks once it is mostly on screen. Cards scrolled into view together
// are looked up in one batched request. Always false on devices with hover.
export function useOnScreenWithoutHover(ref, enabled) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el || typeof IntersectionObserver !== 'function') return undefined
    if (!window.matchMedia?.('(hover: none)').matches) return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.6 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, enabled])
  return visible
}

// When a row of cards scrolls into view, looks up the trailers of all its
// movies in one batched request (a Home row holds at most 12), so neither
// hovering nor scrolling the row sideways needs a request of its own.
export function usePrefetchTrailersWhenVisible(ref, tmdbIds, enabled) {
  const key = enabled ? tmdbIds.filter(Boolean).join(',') : ''
  useEffect(() => {
    const el = ref.current
    if (!key || !el || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      observer.disconnect()
      prefetchTrailers(key.split(',').map(Number))
    }, { threshold: 0.1 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, key])
}
