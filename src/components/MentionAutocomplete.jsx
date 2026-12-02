import Avatar from './Avatar.jsx'
import { loadFriends } from '../lib/friends.js'

// The kit's "@" icon (resources/interaction-icons/at.svg), inline so it takes
// the text colour.
export function AtIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4 7.5" />
    </svg>
  )
}

// The dropdown of friends to pick from. Purely presentational:
//   id          listbox id (options are `${id}-<index>`)
//   items       [{ id, username }]
//   active      highlighted index
//   status      friends store status ('loading' | 'error' | 'ready' | ...)
//   query       what was typed (for the no-results message)
//   onPick(f)   a friend was clicked/tapped
//   onHover(i)
//   style       position
//   hasFriends  false when you have no friends at all
export function SuggestionList({ id, items, active, status, query, onPick, onHover, style, hasFriends, label = 'Friends to tag' }) {
  let note = null
  if (status === 'loading') note = 'Loading friends…'
  else if (status === 'error') {
    note = (
      <>
        Couldn’t load your friends.{' '}
        <button type="button" className="linkbtn" onMouseDown={(e) => e.preventDefault()} onClick={() => loadFriends()}>Try again</button>
      </>
    )
  } else if (!hasFriends) note = 'Add friends to tag them.'
  else if (!items.length) note = query ? <>No friends match <strong>@{query}</strong></> : 'No more friends to tag.'

  return (
    <div className="mention-pop" style={style} onMouseDown={(e) => e.preventDefault()}>
      {note ? (
        <>
          <p className="mention-pop__note" role="status">{note}</p>
          <ul id={id} role="listbox" aria-label={label} hidden />
        </>
      ) : (
        <ul id={id} className="mention-pop__list" role="listbox" aria-label={label}>
          {items.map((friend, i) => (
            <li
              key={friend.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`mention-pop__item${i === active ? ' is-active' : ''}`}
              onPointerDown={(e) => e.preventDefault()}
              onMouseEnter={() => onHover?.(i)}
              onClick={() => onPick(friend)}
            >
              <Avatar userId={friend.id} username={friend.username} size={34} />
              <span className="mention-pop__who">
                <span className="mention-pop__name">{friend.username}</span>
                <span className="mention-pop__meta">@{friend.username} · Friend</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

