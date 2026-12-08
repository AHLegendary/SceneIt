import { useEffect, useRef, useState } from 'react'

// Friend picker used for creating a blend and for inviting someone to one.
// onSubmit(friendIds) may throw an Error with a user-facing message, which is
// shown here with the button turned into a retry.
export default function CreateBlendForm({ title, friends, maxSelect, submitLabel, onSubmit, onCancel }) {
  const heading = useRef(null)
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const eligible = new Set(friends.map((friend) => friend.id))
  const picked = selected.filter((id) => eligible.has(id))
  const atMax = picked.length >= maxSelect

  useEffect(() => {
    heading.current?.focus()
  }, [])

  function toggle(id) {
    setSelected(picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id])
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || picked.length === 0 || picked.length > maxSelect) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(picked)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <form className="blend-form" onSubmit={submit}>
      <h2 className="recs__title" ref={heading} tabIndex={-1}>{title}</h2>
      <p className="friends__hint">
        Pick up to {maxSelect} {maxSelect === 1 ? 'friend' : 'friends'}.
      </p>
      <ul className="board friends__list">
        {friends.map((friend) => {
          const checked = selected.includes(friend.id)
          return (
            <li key={friend.id}>
              <label className="frow blend-form__pick">
                <span className="frow__avatar" aria-hidden="true">{friend.username.charAt(0).toUpperCase()}</span>
                <span className="frow__info">
                  <span className="frow__name">{friend.username}</span>
                </span>
                <span className="frow__actions">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy || (atMax && !checked)}
                    onChange={() => toggle(friend.id)}
                  />
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {error && <div className="notice notice--error" role="alert"><span>{error}</span></div>}
      <div className="blend-form__actions">
        <button type="submit" className="btn btn--sm" disabled={busy || picked.length === 0 || picked.length > maxSelect}>
          {busy ? 'Sending…' : error ? 'Try again' : submitLabel}
        </button>
        <button type="button" className="row__btn" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}
