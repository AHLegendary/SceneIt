import { useId, useMemo, useRef, useState } from 'react'
import { AtIcon, SuggestionList } from './MentionAutocomplete.jsx'
import { useDebounced, useFriendList } from '../lib/useMentionAutocomplete.js'
import { MAX_TAGS, matchFriends } from '../lib/mentions.js'

// "Watched with @…": a compact field for tagging the friends you watched a
// movie with, separate from any @mentions in the review text. Chips for the
// people picked so far (each with a remove button), then a small input that
// suggests your friends as you type. Controlled: `value` is [{ id, username }].
//
// The list opens when you type, click the input or press the down arrow (not
// just on focus, so tabbing through doesn't cover the buttons below).
// Keyboard: type to filter, arrows move, Enter or Tab picks, Escape closes the
// list, Backspace in an empty input removes the last person.
export default function WatchedWithField({ value, onChange, disabled = false, error = null }) {
  const inputId = useId()
  const listId = useId()
  const hintId = useId()
  const { status, friends } = useFriendList()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const query = useDebounced(text.replace(/^@/, '').trim())

  const full = value.length >= MAX_TAGS
  const items = useMemo(
    () => (open && !full ? matchFriends(friends, query, value.map((t) => t.id)) : []),
    [open, full, friends, query, value],
  )
  const highlighted = Math.min(active, Math.max(0, items.length - 1))
  const shown = open && !full && !disabled

  function add(friend) {
    if (value.some((t) => t.id === friend.id) || full) return
    onChange([...value, { id: friend.id, username: friend.username }])
    setText('')
    setActive(0)
    inputRef.current?.focus()
  }

  function remove(id) {
    onChange(value.filter((t) => t.id !== id))
    inputRef.current?.focus()
  }

  function onKeyDown(e) {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return
    if (e.key === 'Backspace' && !text && value.length) {
      e.preventDefault()
      remove(value[value.length - 1].id)
      return
    }
    if (!shown) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault()
      setActive((highlighted + 1) % items.length)
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault()
      setActive((highlighted - 1 + items.length) % items.length)
    } else if ((e.key === 'Enter' || (e.key === 'Tab' && text)) && items.length) {
      // The list may still show the last (debounced) query; pick from what's typed now.
      const typed = text.replace(/^@/, '').trim()
      const choice = typed === query ? items[highlighted] : matchFriends(friends, typed, value.map((t) => t.id))[0]
      e.preventDefault()
      if (choice) add(choice)
    } else if (e.key === 'Enter') {
      e.preventDefault() // never submits anything
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div className="withfield">
      <label className="withfield__label" htmlFor={inputId}>
        <AtIcon size={16} />
        Watched with
        <span className="withfield__opt">optional</span>
      </label>
      <div
        className={`withfield__box${error ? ' is-invalid' : ''}${disabled ? ' is-disabled' : ''}`}
        onClick={() => {
          inputRef.current?.focus()
          setOpen(true)
        }}
      >
        {value.map((tag) => (
          <span key={tag.id} className="withfield__chip">
            @{tag.username}
            <button
              type="button"
              className="withfield__remove"
              onClick={(e) => {
                e.stopPropagation()
                remove(tag.id)
              }}
              disabled={disabled}
              aria-label={`Remove ${tag.username}`}
            >
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={inputId}
          className="withfield__input"
          type="text"
          value={text}
          placeholder={full ? `Up to ${MAX_TAGS} friends` : value.length ? 'Add another friend' : 'Tag friends you watched it with'}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={disabled || full}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={shown && items.length > 0}
          aria-describedby={hintId}
          aria-controls={listId}
          aria-activedescendant={shown && items.length ? `${listId}-${highlighted}` : undefined}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
            setActive(0)
          }}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </div>
      <p className="sr-only" id={hintId}>Separate from your review. Only the friends you pick are tagged, and they get a notification.</p>
      {!shown && <ul id={listId} role="listbox" aria-label="Friends you watched it with" hidden />}
      {shown && (
        <SuggestionList
          id={listId}
          items={items}
          active={highlighted}
          status={status}
          query={query}
          hasFriends={friends.length > 0}
          onPick={add}
          onHover={setActive}
          label="Friends you watched it with"
        />
      )}
      {error && <p className="reviewbox__error" role="alert">{error}</p>}
    </div>
  )
}
