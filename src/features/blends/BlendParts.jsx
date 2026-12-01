import { useEffect, useId, useRef, useState } from 'react'
import Avatar from '../../components/Avatar.jsx'
import { imageUrl } from '../../lib/localStore.js'
import useFocusTrap from '../../lib/useFocusTrap.js'
import { BLEND_MAX_MEMBERS } from './blends.js'
import { coverPath } from './blendRecs.js'
import { COMPATIBILITY_OPTIONS } from './compatibility.js'

// Small pieces shared by the Movie Blend overview and blend pages.

const ART = `${import.meta.env.BASE_URL}blend/`

// ------------------------------------------------------------------ cover
// The blend's cover: the backdrop of its first recommendation that has one
// (coverPath). Without one, the kit's film-strip art stands in; it has no text.
export function BlendCover({ movies, className = '' }) {
  const path = coverPath(movies)
  const [failed, setFailed] = useState(null)
  const src = path && failed !== path ? imageUrl(path, 'w780') : null
  return (
    <span className={`mb-cover${src ? '' : ' mb-cover--fallback'} ${className}`} aria-hidden="true">
      {src ? (
        <img src={src} alt="" decoding="async" onError={() => setFailed(path)} />
      ) : (
        <img src={`${ART}invite-film.png`} alt="" decoding="async" />
      )}
      <span className="mb-cover__glass" />
    </span>
  )
}

// ------------------------------------------------------------------ avatars
// Each member's picture or initial, in a coloured ring, then the open seats
// (dashed and empty, never "+N people"). Names are in the list's label.
const RINGS = ['teal', 'violet', 'green', 'gold', 'blue']

export function BlendAvatars({ members, size = 40, showSeats = true }) {
  const open = Math.max(0, BLEND_MAX_MEMBERS - members.length)
  const names = members.map((m) => m.username).join(', ')
  const label = `Members: ${names}${showSeats && open ? `. ${open} open ${open === 1 ? 'seat' : 'seats'}` : ''}`
  return (
    <ul className="mb-avatars" aria-label={label} style={{ '--av': size }}>
      {members.map((m, i) => (
        <li key={m.id ?? m.username} className={`mb-avatar mb-avatar--${RINGS[i % RINGS.length]}`} title={m.username}>
          <Avatar userId={m.id} username={m.username} size={size} />
        </li>
      ))}
      {showSeats &&
        Array.from({ length: open }, (_, i) => (
          <li key={`seat-${i}`} className="mb-avatar mb-avatar--seat" aria-hidden="true" title="Open seat" />
        ))}
    </ul>
  )
}

// ------------------------------------------------------------------ compatibility
// The meter and its "i" explanation. compatibility comes from the server
// (src/features/blends/compatibility.js publicCompatibility); null while it
// loads. No number is ever shown that the server didn't compute.
function coverageText(c) {
  if (!c?.pairCount) return null
  const parts = []
  if (c.coverage.full) parts.push(`${c.coverage.full} with ${COMPATIBILITY_OPTIONS.fullShared}+ shared ranked movies`)
  if (c.coverage.reduced) parts.push(`${c.coverage.reduced} with ${COMPATIBILITY_OPTIONS.minShared}–${COMPATIBILITY_OPTIONS.fullShared - 1} shared (rank counts for less)`)
  if (c.coverage.genreOnly) parts.push(`${c.coverage.genreOnly} on genres only (under ${COMPATIBILITY_OPTIONS.minShared} shared)`)
  if (c.coverage.missing) parts.push(`${c.coverage.missing} without enough rankings yet`)
  const pairs = `${c.pairCount} member ${c.pairCount === 1 ? 'pair' : 'pairs'}`
  return `Evidence across ${pairs}: ${parts.join('; ')}.`
}

function unavailableText(c) {
  if (!c) return 'Unavailable'
  if (c.memberCount < 2) return 'Needs 2 members'
  return 'Not enough shared rankings'
}

export function CompatibilityMeter({ compatibility, loading = false, size = 'md' }) {
  const [open, setOpen] = useState(false)
  const popId = useId()
  const wrap = useRef(null)
  const c = compatibility
  const percent = Number.isFinite(c?.percent) ? c.percent : null
  const preliminary = percent !== null && c.mode === 'preliminary'

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false)
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  return (
    <div className={`mb-compat mb-compat--${size}`} ref={wrap}>
      <div className="mb-compat__label">
        <span>Compatibility</span>
        <button
          type="button"
          className="mb-compat__info"
          aria-label="How compatibility works"
          aria-expanded={open}
          aria-controls={popId}
          onClick={() => setOpen((v) => !v)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 7.6h.01" />
          </svg>
        </button>
        {preliminary && <span className="mb-compat__tag">Preliminary</span>}
      </div>
      {loading && !c ? (
        <div className="mb-compat__row" aria-busy="true">
          <span className="mb-compat__bar mb-compat__bar--loading" />
          <span className="mb-compat__value mb-compat__value--muted">…</span>
        </div>
      ) : percent !== null ? (
        <div className="mb-compat__row">
          <span
            className="mb-compat__bar"
            role="meter"
            aria-label={`Compatibility${preliminary ? ', preliminary' : ''}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`${percent}%`}
          >
            <span className="mb-compat__fill" style={{ width: `${percent}%` }} />
          </span>
          <span className="mb-compat__value">{percent}%</span>
        </div>
      ) : (
        <div className="mb-compat__row">
          <span className="mb-compat__bar mb-compat__bar--none" aria-hidden="true" />
          <span className="mb-compat__value mb-compat__value--muted">{unavailableText(c)}</span>
        </div>
      )}
      {open && (
        <div id={popId} className="mb-compat__pop" role="note">
          <p className="mb-compat__pop-title">How compatibility works</p>
          <p>
            For each pair of members we take the movies you&apos;ve both ranked and compare them two at a time: the same
            order (or both tied) counts as agreement, the opposite order as disagreement, one tie as half.
          </p>
          <p>
            That agreement is 70% of a pair&apos;s score once you share {COMPATIBILITY_OPTIONS.fullShared}+ ranked
            movies, less with {COMPATIBILITY_OPTIONS.minShared}–{COMPATIBILITY_OPTIONS.fullShared - 1}. The rest is how
            similar your genre tastes are, weighted by how high you ranked each movie. Under{' '}
            {COMPATIBILITY_OPTIONS.minShared} shared movies only genres count. The group score is the average of every
            pair.
          </p>
          {coverageText(c) && <p>{coverageText(c)}</p>}
          {percent === null && c && c.memberCount >= 2 && (
            <p>Each pair needs {COMPATIBILITY_OPTIONS.minShared}+ shared ranked movies, or {COMPATIBILITY_OPTIONS.minShared}+ ranked movies with genres each.</p>
          )}
          {preliminary && <p>Marked preliminary while some pairs share fewer than {COMPATIBILITY_OPTIONS.fullShared} ranked movies.</p>}
          <p className="mb-compat__pop-note">
            Updates when anyone ranks or reranks a movie, or when members join or leave. It shows how much your rankings
            agree, not a promise you&apos;ll all enjoy a movie.
          </p>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ confirm
// Asks before anything that can't be undone (leaving, disbanding, removing a
// member, cancelling an invite). Escape and the backdrop cancel.
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = 'Cancel', busy = false, error, onConfirm, onCancel }) {
  const titleId = useId()
  const trapRef = useFocusTrap()

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !busy && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel, busy])

  return (
    <div className="overlay overlay--top overlay--center" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div ref={trapRef} className="dialog unlocked mb-confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="unlocked__title">{title}</h2>
        <div className="unlocked__text">{children}</div>
        {error && <div className="notice notice--error" role="alert"><span>{error}</span></div>}
        <div className="unlocked__actions">
          <button type="button" className="btn btn--light" onClick={onCancel} disabled={busy} autoFocus>{cancelLabel}</button>
          <button type="button" className="btn btn--danger" onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ icons
// The kit's outline icons (resources/.../icons), kept here so the shared
// Icon.jsx isn't touched by this feature. Decorative.
const KIT_ICONS = {
  mail: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m2 6 10 7L22 6" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></>,
  crown: <path d="m2 6 5 5 5-8 5 8 5-5-3 13H5Z" />,
  play: <path d="m7 4 14 8-14 8Z" />,
  users: <><circle cx="9" cy="8" r="3" /><path d="M2 20v-2a7 7 0 0 1 14 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5" /></>,
  sparkles: <><path d="m11 3 2.4 5.6L19 11l-5.6 2.4L11 19l-2.4-5.6L3 11l5.6-2.4Z" /><path d="m19 2 .9 2.1L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.9Z" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="m15 5-7 7 7 7" />,
  manage: <><circle cx="9" cy="8" r="3" /><path d="M2 20v-2a7 7 0 0 1 11-5.7" /><circle cx="18" cy="17" r="2.2" /><path d="M18 12.5v2.3M18 19.2v2.3M22 17h-1.8M15.8 17H14M20.8 14.2l-1.2 1.2M16.4 18.6l-1.2 1.2M20.8 19.8l-1.2-1.2M16.4 15.4l-1.2-1.2" /></>,
}

export function KitIcon({ name, size = 20, className = '', filled = false }) {
  return (
    <svg
      className={`mb-icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {KIT_ICONS[name]}
    </svg>
  )
}

// Section heading: cyan icon, title, count pill, light line to the edge.
export function SectionHead({ icon, title, count, id }) {
  return (
    <h2 className="mb-section__head" id={id}>
      <KitIcon name={icon} size={32} className="mb-section__icon" />
      <span className="mb-section__title">{title}</span>
      {count !== undefined && <span className="mb-count">{count}</span>}
      <span className="mb-section__line" aria-hidden="true" />
    </h2>
  )
}
