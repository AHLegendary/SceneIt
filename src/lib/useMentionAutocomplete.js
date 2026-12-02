import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { activeMentionQuery, insertMention, matchFriends } from './mentions.js'
import { useFriends } from './useFriends.js'

// How long typing has to pause before the list filters again.
export const SEARCH_DEBOUNCE_MS = 120

// The signed-in user's accepted friends, from the friends store (loaded at
// login), as { status, friends: [{ id, username }] }.
export function useFriendList() {
  const { status, list } = useFriends()
  const friends = useMemo(() => (list ?? []).filter((f) => f.direction === 'friends'), [list])
  return { status, friends }
}

// `value`, delayed until it stops changing for `ms`.
export function useDebounced(value, ms = SEARCH_DEBOUNCE_MS) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (settled === value) return undefined
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms, settled])
  return settled
}

// Where the caret (character `position`) is drawn inside a textarea, in px
// from the textarea's top-left corner, by copying its text and styles into a
// hidden element. { top, left, height }.
const MIRRORED = [
  'boxSizing', 'width', 'overflowX', 'overflowY', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth',
  'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant',
  'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform',
  'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize',
]
export function caretCoordinates(element, position) {
  const style = window.getComputedStyle(element)
  const mirror = document.createElement('div')
  for (const prop of MIRRORED) mirror.style[prop] = style[prop]
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', height: 'auto' })
  mirror.textContent = element.value.slice(0, position)
  const marker = document.createElement('span')
  marker.textContent = element.value.slice(position) || '.'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 15) * 1.5
  const coords = { top: marker.offsetTop, left: marker.offsetLeft, height: lineHeight }
  mirror.remove()
  return coords
}

// @mention autocomplete for a textarea. Typing @ (then part of a username)
// opens a list of your friends; arrows move, Enter or Tab picks, Escape
// closes, a click or tap picks. Picking replaces the @word with
// "@username ". Nothing is saved here: the text is plain, and the database
// turns @usernames of friends into mentions when the post is saved.
//
// Returns props to spread on the textarea, and props for the <SuggestionList>
// to render next to it (inside a position: relative wrapper), or null.
export function useMentionAutocomplete({ enabled, value, onChange, inputRef }) {
  const listId = useId()
  const { status, friends } = useFriendList()
  const [token, setToken] = useState(null) // { start, query } of the @word at the caret
  const [dismissedAt, setDismissedAt] = useState(null) // start of a token closed with Escape
  const [active, setActive] = useState(0)
  const [position, setPosition] = useState(null)
  const caretAfter = useRef(null)
  const query = useDebounced(token?.query ?? '')

  const open = Boolean(enabled && token && token.start !== dismissedAt)
  const items = useMemo(() => (open ? matchFriends(friends, query) : []), [open, friends, query])
  const shown = open && (items.length > 0 || status !== 'ready' || query === (token?.query ?? '') )
  const highlighted = Math.min(active, Math.max(0, items.length - 1))

  // Put the caret after an inserted @username once the new text is rendered.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (caretAfter.current === null || !el) return
    el.focus()
    el.setSelectionRange(caretAfter.current, caretAfter.current)
    caretAfter.current = null
  })

  // Reads the @word at the caret, and where to draw the list.
  function sync(element = inputRef.current) {
    if (!enabled || !element) return
    const next = activeMentionQuery(element.value, element.selectionStart ?? element.value.length)
    setToken((prev) => (prev?.start === next?.start && prev?.query === next?.query ? prev : next))
    if (!next) {
      setDismissedAt(null)
      return
    }
    if (next.start !== token?.start) setActive(0)
    const coords = caretCoordinates(element, next.start)
    const box = element.parentElement?.getBoundingClientRect()
    const width = box?.width ?? 0
    const popupWidth = Math.min(300, width || 300)
    // Hang the list just under the caret's line (like the storyboard), so the
    // line being typed stays visible. If there isn't room below it on screen
    // (a phone with the keyboard up), open it above the line instead, and
    // never taller than the room there is.
    const lineTop = element.offsetTop + coords.top - element.scrollTop
    const lineBottom = lineTop + coords.height
    const left = Math.max(0, Math.min(element.offsetLeft + coords.left, (width || popupWidth) - popupWidth))
    const viewport = window.visualViewport?.height ?? window.innerHeight
    const boxTop = box?.top ?? 0
    const below = viewport - (boxTop + lineBottom) - 12
    const above = boxTop + lineTop - 12
    const flip = below < 160 && above > below
    const maxHeight = Math.max(120, Math.min(294, flip ? above : below))
    setPosition(flip
      ? { bottom: (element.parentElement?.offsetHeight ?? 0) - lineTop + 2, left, width: popupWidth, maxHeight }
      : { top: lineBottom + 2, left, width: popupWidth, maxHeight })
  }

  function pick(friend) {
    const el = inputRef.current
    if (!token || !el) return
    const caret = el.selectionStart ?? value.length
    const next = insertMention(value, token.start, Math.max(caret, token.start + 1 + token.query.length), friend.username)
    caretAfter.current = next.caret
    setToken(null)
    onChange(next.text)
  }

  function onKeyDown(e) {
    if (!shown) return
    // While an IME is composing, keys belong to it.
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault()
      setActive((highlighted + 1) % items.length)
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault()
      setActive((highlighted - 1 + items.length) % items.length)
    } else if ((e.key === 'Enter' || e.key === 'Tab') && items.length) {
      // The list may still show the last (debounced) query; pick from what's typed now.
      const live = matchFriends(friends, token.query)
      const choice = query === token.query ? items[highlighted] : live[0]
      if (!choice) return
      e.preventDefault()
      pick(choice)
    } else if (e.key === 'Escape') {
      // Close the list only; don't let the dialog around it close too.
      e.preventDefault()
      e.stopPropagation()
      setDismissedAt(token.start)
    }
  }

  // ARIA 1.2 combobox on the textarea: it owns the listbox (always in the
  // page, hidden while closed) and says whether it's open.
  const inputProps = enabled
    ? {
        role: 'combobox',
        onKeyDown,
        onKeyUp: (e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) sync(e.currentTarget)
        },
        onClick: (e) => sync(e.currentTarget),
        onBlur: () => setToken(null),
        'aria-autocomplete': 'list',
        'aria-haspopup': 'listbox',
        'aria-expanded': shown && items.length > 0,
        'aria-controls': listId,
        'aria-activedescendant': shown && items.length ? `${listId}-${highlighted}` : undefined,
      }
    : {}

  // Props for <SuggestionList>, or null while it's closed.
  const popup = shown
    ? {
        id: listId,
        items,
        active: highlighted,
        status,
        query,
        hasFriends: friends.length > 0,
        onPick: pick,
        onHover: setActive,
        style: position
          ? {
              top: position.top ?? 'auto',
              bottom: position.bottom ?? 'auto',
              left: position.left,
              width: position.width,
              '--pop-max': `${position.maxHeight}px`,
            }
          : undefined,
      }
    : null
  const announcement = shown && items.length
    ? `${items.length} ${items.length === 1 ? 'friend' : 'friends'} found. Use the up and down arrows to choose, Enter to tag.`
    : ''

  return { inputProps, popup, announcement, sync, open: shown, listId }
}
