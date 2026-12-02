import { useEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import './LikeButton.css'

// A heart with a count, for a review or a comment. The heart fills right away
// (optimistic); the database's answer then sets the real count, and a failure
// puts it back and says so. While a save is on its way, more clicks only
// change what we ask for next, so fast clicking never sends duplicates and the
// last click wins.
//
//   likes     { count, mine } from the server
//   onSave    async (liked) => { liked, count }; throws an Error with a message
//   onLogin   called instead when the viewer isn't logged in (null = logged in)
//   label     what is being liked, for screen readers ("review by sam")
//   size      icon size; comments use a smaller heart
export default function LikeButton({ likes, onSave, onLogin = null, label, size = 22, className = '' }) {
  const [state, setState] = useState({ liked: likes.mine, count: likes.count })
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const wanted = useRef(null) // the state to send once the current save finishes
  const confirmed = useRef({ liked: likes.mine, count: likes.count })

  // New data from the server (a reload) replaces ours when nothing is in flight.
  useEffect(() => {
    if (pending.current) return
    confirmed.current = { liked: likes.mine, count: likes.count }
    setState(confirmed.current)
  }, [likes.mine, likes.count])

  async function send(liked) {
    pending.current = true
    try {
      const saved = await onSave(liked)
      confirmed.current = { liked: saved.liked, count: saved.count }
      setError(null)
    } catch (e) {
      wanted.current = null
      setError(e.message)
    }
    pending.current = false
    if (wanted.current !== null && wanted.current !== confirmed.current.liked) {
      const next = wanted.current
      wanted.current = null
      return send(next)
    }
    wanted.current = null
    setState(confirmed.current)
    return undefined
  }

  function toggle() {
    if (onLogin) return onLogin()
    const liked = !state.liked
    setState((s) => ({ liked, count: s.count === null ? null : Math.max(0, s.count + (liked ? 1 : -1)) }))
    if (pending.current) {
      wanted.current = liked
      return undefined
    }
    return send(liked)
  }

  const action = state.liked ? 'Unlike' : 'Like'
  const countLabel = state.count === null ? '' : `. ${state.count} ${state.count === 1 ? 'like' : 'likes'}`
  return (
    <span className={`like ${className}`.trim()}>
      <button
        type="button"
        className={`like__btn${state.liked ? ' is-liked' : ''}`}
        aria-pressed={state.liked}
        aria-label={`${action} ${label}${countLabel}`}
        title={onLogin ? 'Log in to like' : undefined}
        onClick={toggle}
      >
        <Icon name={state.liked ? 'heartFill' : 'heart'} size={size} />
        {state.count !== null && <span className="like__count" aria-hidden="true">{state.count.toLocaleString()}</span>}
      </button>
      {error && <span className="like__error" role="alert">{error}</span>}
    </span>
  )
}
