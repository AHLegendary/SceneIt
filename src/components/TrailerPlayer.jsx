import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon.jsx'
import { EMBED_ORIGIN, embedErrorMessage, embedUrl, watchUrl } from '../lib/trailerPick.js'
import { TrailerContext } from '../lib/useTrailer.js'
import useFocusTrap from '../lib/useFocusTrap.js'
import './trailer.css'

// Trailer playback. One <TrailerProvider> near the top of the app owns the
// only player: opening a trailer replaces whatever was playing, closing
// unmounts the player (so the video stops), and while `disabled` (a
// head-to-head comparison is on screen) nothing plays and any open trailer
// closes. Cards and the details panel call useTrailerPlayer().open(...)
// (see lib/useTrailer.js).

export function TrailerProvider({ disabled = false, children }) {
  // { movie, trailer, anchor (element to place it over, or null), returnFocus (element) }
  const [active, setActive] = useState(null)
  const close = useCallback(() => setActive(null), [])
  const open = useCallback(
    ({ movie, trailer, anchor = null, returnFocus = null }) => {
      if (disabled || !trailer) return
      setActive({ movie, trailer, anchor, returnFocus, at: Date.now() })
    },
    [disabled],
  )
  // A comparison started (or another reason to stop): close the player.
  if (disabled && active) setActive(null)
  const value = useMemo(() => ({ open, close, enabled: !disabled }), [open, close, disabled])

  return (
    <TrailerContext.Provider value={value}>
      {children}
      {active && <TrailerOverlay key={active.at} {...active} onClose={close} />}
    </TrailerContext.Provider>
  )
}

// ------------------------------------------------------------------ overlay

const NARROW = 760
const MARGIN = 16
const MAX_W = 880
const EDGE = 48 // keep clear of the row's arrows
const CHROME_H = 104 // header + footer around the 16:9 video

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// Where the anchored player goes: as wide as the row it came from (up to
// MAX_W), centered on the card, over the rail, inside the viewport. Narrow
// screens and the details panel (no anchor) get a centered dialog instead.
function placement(anchor) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (!anchor || !anchor.isConnected || vw < NARROW) return null
  const stage = anchor.closest('.ch-stage') ?? anchor
  const s = stage.getBoundingClientRect()
  const a = anchor.getBoundingClientRect()
  const nav = document.querySelector('.nav')?.getBoundingClientRect().bottom ?? 0
  const top0 = Math.max(MARGIN, nav + 8)
  let width = Math.min(MAX_W, s.width - 2 * MARGIN, vw - 2 * MARGIN)
  const fit = vh - top0 - MARGIN
  if (width * (9 / 16) + CHROME_H > fit) width = Math.max(320, (fit - CHROME_H) * (16 / 9))
  const height = width * (9 / 16) + CHROME_H
  // Centered on the card, but kept inside the row's content edges (and the viewport).
  const lo = Math.max(MARGIN, s.left + EDGE)
  const hi = Math.min(vw - MARGIN, s.right - EDGE) - width
  const left = hi < lo ? Math.max(MARGIN, (vw - width) / 2) : Math.min(Math.max(a.left + a.width / 2 - width / 2, lo), hi)
  const top = Math.min(Math.max(s.top + s.height / 2 - height / 2, top0), Math.max(top0, vh - height - MARGIN))
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width) }
}

function TrailerOverlay({ movie, trailer, anchor, returnFocus, onClose }) {
  const titleId = useId()
  const trapRef = useFocusTrap()
  const closeButton = useRef(null)
  const frame = useRef(null)
  const downOnBackdrop = useRef(false)
  const [place, setPlace] = useState(null)
  const [error, setError] = useState(() => (typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : null))
  const [slow, setSlow] = useState(false)
  const autoplay = !reducedMotion()
  const src = embedUrl(trailer, { autoplay, origin: window.location.origin })
  const external = watchUrl(trailer)
  const heading = `${movie.title} — ${trailer.name}`
  const meta = [movie.year, movie.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ')

  useLayoutEffect(() => {
    const measure = () => setPlace(placement(anchor))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor])

  // Focus the close button, stop the page scrolling, close on Escape (before
  // a details panel underneath sees the key), and give focus back on close.
  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true })
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prev
      const target = returnFocus?.isConnected ? returnFocus : null
      target?.focus({ preventScroll: true })
    }
  }, [onClose, returnFocus])

  // The YouTube player reports errors (embedding disabled, removed video...)
  // by postMessage once told we're listening. Messages from anywhere else are ignored.
  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== EMBED_ORIGIN || e.source !== frame.current?.contentWindow) return
      let data = e.data
      if (typeof data === 'string') {
        try { data = JSON.parse(data) } catch { return }
      }
      if (data?.event === 'onError') setError(Number(data.info))
    }
    window.addEventListener('message', onMessage)
    const timer = setTimeout(() => setSlow(true), 12000)
    return () => {
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
    }
  }, [])

  function onFrameLoad() {
    setSlow(false)
    try {
      frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: titleId, channel: 'widget' }), EMBED_ORIGIN)
    } catch {
      // The player still works; we just won't hear about its errors.
    }
  }

  const style = place ? { left: place.left, top: place.top, width: place.width } : undefined

  return createPortal(
    <div
      className={`trailer-layer${place ? ' trailer-layer--anchored' : ''}`}
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose() }}
    >
      <section
        ref={trapRef}
        className={`trailer${place ? ' trailer--anchored' : ' trailer--dialog'}${autoplay ? '' : ' trailer--still'}`}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="trailer__head">
          <div className="trailer__heading">
            <h2 className="trailer__title" id={titleId}>{heading}</h2>
            {meta && <p className="trailer__meta">{meta}</p>}
          </div>
          <button ref={closeButton} type="button" className="trailer__close" onClick={onClose} aria-label="Close trailer">
            <Icon name="close" size={18} strokeWidth={2} />
          </button>
        </header>
        <div className="trailer__frame">
          {error !== null ? (
            <div className="trailer__fallback" role="alert">
              <p>{embedErrorMessage(error)}</p>
              {external && (
                <a className="btn btn--light" href={external} target="_blank" rel="noreferrer">
                  Watch on YouTube
                </a>
              )}
            </div>
          ) : (
            <iframe
              ref={frame}
              src={src}
              title={`${movie.title} trailer (YouTube)`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={onFrameLoad}
            />
          )}
        </div>
        <footer className="trailer__foot">
          <span className="trailer__note">
            {error !== null ? null : autoplay ? (
              <>
                <svg className="trailer__note-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6" />
                </svg>
                Starts muted. Use the player&apos;s controls to unmute.
              </>
            ) : (
              'Press play in the player to start.'
            )}
            {slow && error === null && <span className="trailer__slow"> Taking a while? Try YouTube.</span>}
          </span>
          {external && (
            <a className="trailer__external" href={external} target="_blank" rel="noreferrer">
              Watch on YouTube
              <Icon name="arrow" size={14} strokeWidth={2} />
            </a>
          )}
        </footer>
      </section>
    </div>,
    document.body,
  )
}

// The round play control for cards (kit icon: resources/interaction-icons/play.svg).
export function PlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m7 4 14 8-14 8Z" />
    </svg>
  )
}
