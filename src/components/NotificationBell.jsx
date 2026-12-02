import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import {
  loadNotifications,
  markAllRead,
  markAllSeen,
  openNotification,
  setTagRemoved,
  unreadCount,
  unseenCount,
} from '../lib/notifications.js'
import { timeAgo } from '../lib/timeAgo.js'
import { useNotifications } from '../lib/useNotifications.js'
import useFocusTrap from '../lib/useFocusTrap.js'

// What the "no longer available" popup says, by kind of notification.
const GONE_COMMENT = 'This comment is no longer available.'
const GONE_REVIEW = 'This review is no longer available.'
const GONE_REQUEST = 'This request is no longer pending.'
const GONE_TAG = 'This tag is no longer available.'

// The popup text for a notification whose target is gone.
function goneMessage(n) {
  if (n.type === 'comment' || n.type === 'reply') return GONE_COMMENT
  if (n.type === 'content_hidden' || n.type === 'mention') return n.commentId ? GONE_COMMENT : GONE_REVIEW
  if (n.type === 'watched_with') return GONE_TAG
  return GONE_REQUEST
}

// What a click on an available notification does: go to its page.
function goTo(href) {
  window.location.hash = href
}

// The bell in the top nav: a badge with how many notifications you haven't
// seen, and a dropdown panel with the list (newest first).
//
//   * Opening the panel marks everything *seen* (the badge goes to 0).
//   * A row stays "unread" (tinted, with a dot) until you click it, or use
//     "Mark all read".
//   * Clicking a row asks the database whether its target still exists right
//     now. If it does, the panel closes and you go there; if not, you stay
//     where you are and a small popup says so.
//
// Escape, a click outside, or moving to another page closes the panel (the same
// behaviour as ProfileMenu).
export default function NotificationBell({ current }) {
  const { status, list, error } = useNotifications()
  const [open, setOpen] = useState(false)
  const [opening, setOpening] = useState(null) // id of the row being opened
  const [openError, setOpenError] = useState(null)
  const [gone, setGone] = useState(null) // the popup message, or null
  const [untagged, setUntagged] = useState(() => new Set()) // tags removed from this panel (Undo is offered)
  const [untagging, setUntagging] = useState(null) // id being removed/restored
  const wrap = useRef(null)
  const bellButton = useRef(null)
  const closeButton = useRef(null)
  const panelId = useId()
  const titleId = useId()

  const unseen = unseenCount({ list })
  const unread = unreadCount({ list })

  const close = useCallback(() => setOpen(false), [])

  // Moving to another page closes it. Done while rendering, the way React
  // recommends for state that follows a prop.
  const [seenPage, setSeenPage] = useState(current)
  if (seenPage !== current) {
    setSeenPage(current)
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return undefined
    const mobile = window.matchMedia('(max-width: 760px)').matches
    if (mobile) closeButton.current?.focus({ preventScroll: true })
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      close()
      if (mobile) bellButton.current?.focus({ preventScroll: true })
    }
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && close()
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, close])

  async function toggle() {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    setOpenError(null)
    // Fresh list first, so what you see is what gets marked seen.
    await loadNotifications()
    await markAllSeen()
  }

  // "Remove tag" on a mention / watched-with row, and its Undo. No
  // confirmation: Undo puts it back.
  async function toggleTag(notification, removed) {
    setOpenError(null)
    setUntagging(notification.id)
    try {
      await setTagRemoved(notification.id, removed)
      setUntagged((prev) => {
        const next = new Set(prev)
        if (removed) next.add(notification.id)
        else next.delete(notification.id)
        return next
      })
    } catch (e) {
      setOpenError(e.message)
    } finally {
      setUntagging(null)
    }
  }

  async function click(notification) {
    setOpenError(null)
    setOpening(notification.id)
    try {
      const result = await openNotification(notification.id)
      setOpen(false)
      if (result.available) {
        goTo(result.href)
      } else {
        setGone(goneMessage(notification))
        loadNotifications() // so the row shows it is gone the next time the panel opens
      }
    } catch (e) {
      setOpenError(e.message)
    } finally {
      setOpening(null)
    }
  }

  return (
    <div className="notif" ref={wrap}>
      <button
        type="button"
        ref={bellButton}
        className={`nav__link nav__link--bell${open ? ' is-open' : ''}`}
        aria-label={unseen > 0 ? `Notifications, ${unseen} unseen` : 'Notifications'}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <Icon name="bell" size={20} />
        <span className="nav__mobile-label" aria-hidden="true">Alerts</span>
        {unseen > 0 && (
          <span className="badge" aria-hidden="true">
            {unseen > 9 ? '9+' : unseen}
          </span>
        )}
      </button>

      <div id={panelId} className="notif__panel" role="region" aria-labelledby={titleId} hidden={!open}>
        {open && (
          <>
            <div className="notif__head">
              <button ref={closeButton} type="button" className="notif__close" aria-label="Close notifications" onClick={() => {
                close()
                bellButton.current?.focus({ preventScroll: true })
              }}>
                <Icon name="close" size={20} />
              </button>
              <h2 id={titleId} className="notif__title">Notifications</h2>
              {unread > 0 && (
                <button type="button" className="notif__markall" onClick={markAllRead}>
                  Mark all read
                </button>
              )}
            </div>

            {status === 'error' && (
              <div className="profile__alert" role="alert">
                {error}{' '}
                <button type="button" className="profile__link" onClick={loadNotifications}>Try again</button>
              </div>
            )}
            {openError && <div className="profile__alert" role="alert">{openError}</div>}

            {list.length === 0 ? (
              status === 'loading' ? (
                <p className="notif__empty">Loading…</p>
              ) : status === 'error' ? null : (
                <p className="notif__empty">No notifications yet.</p>
              )
            ) : (
              <ul className="notif__list">
                {list.map((n) => untagged.has(n.id) ? (
                  <li key={n.id}>
                    <div className="notif__row notif__row--untagged" role="status">
                      <span className="notif__dot" aria-hidden="true" />
                      <span className="notif__text">You removed your tag.</span>
                      <button type="button" className="notif__untag" onClick={() => toggleTag(n, false)} disabled={untagging !== null}>
                        Undo
                      </button>
                    </div>
                  </li>
                ) : (
                  <li key={n.id} className={isTag(n) ? 'notif__item--tag' : undefined}>
                    <button
                      type="button"
                      className={`notif__row${n.readAt ? '' : ' is-unread'}`}
                      disabled={opening !== null}
                      onClick={() => click(n)}
                    >
                      <span className="notif__dot" aria-hidden="true" />
                      <span className="notif__text">
                        <span className="notif__line">
                          {!n.readAt && <span className="sr-only">Unread. </span>}
                          <Sentence n={n} />
                          <span className="notif__time"> · {timeAgo(n.createdAt)}</span>
                        </span>
                        {n.preview && <span className="notif__preview">{n.preview}</span>}
                      </span>
                    </button>
                    {isTag(n) && (
                      <button
                        type="button"
                        className="notif__untag"
                        onClick={() => toggleTag(n, true)}
                        disabled={untagging !== null || opening !== null}
                        aria-label={n.type === 'watched_with' ? `Remove my watched-with tag from ${n.actorUsername ?? 'this'}` : `Remove my tag from this ${n.commentId ? 'comment' : 'review'}`}
                      >
                        Remove tag
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {gone && <GoneDialog message={gone} onClose={() => setGone(null)} />}
    </div>
  )
}

// Tags you can take yourself off from the bell.
const isTag = (n) => n.type === 'mention' || n.type === 'watched_with'

// "alex commented on your review of Dune", and so on, per kind.
function Sentence({ n }) {
  const who = <strong>{n.actorUsername ?? 'Someone'}</strong>
  const movie = n.movieTitle ? <strong>{n.movieTitle}</strong> : null
  switch (n.type) {
    case 'comment':
      return <>{who} commented on your review{movie && <> of {movie}</>}</>
    case 'reply':
      return <>{who} replied to your comment{movie && <> on {movie}</>}</>
    case 'friend_request':
      return <>{who} sent you a friend request</>
    case 'blend_invite':
      return <>{who} invited you to a Movie Blend</>
    case 'mention':
      return n.commentId
        ? <>{who} mentioned you in a comment{movie && <> on {movie}</>}</>
        : <>{who} mentioned you in a review{movie && <> of {movie}</>}</>
    case 'watched_with':
      return <>{who} tagged you as watching {movie ?? 'a movie'} with them</>
    // No actor: we don't say which moderator did it.
    case 'content_hidden':
      return n.commentId
        ? <>Your comment on a review{movie && <> of {movie}</>} was hidden by a moderator.</>
        : <>Your review{movie && <> of {movie}</>} was hidden by a moderator.</>
    default:
      return <>{who} did something</>
  }
}

// The popup for a notification whose target is gone. Reuses the dialog look of
// RecsUnlockedDialog. Escape and a click on the backdrop close it.
function GoneDialog({ message, onClose }) {
  const titleId = useId()
  const trapRef = useFocusTrap()

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="overlay overlay--top overlay--center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={trapRef} className="dialog notif__gone" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <p id={titleId} className="notif__gonetext">{message}</p>
        <div className="unlocked__actions">
          <button type="button" className="btn btn--accent" onClick={onClose} autoFocus>OK</button>
        </div>
      </div>
    </div>
  )
}
