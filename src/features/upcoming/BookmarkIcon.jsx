// The bookmark from the approved interaction icons
// (resources/interaction-icons/bookmark.svg and bookmark-filled.svg): an
// outline when not saved, filled when saved.
export default function BookmarkIcon({ filled = false, size = 18 }) {
  return (
    <svg className="up-bm__icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M6 4h12v17l-6-4-6 4z" fill={filled ? 'currentColor' : 'none'} />
    </svg>
  )
}

// The calendar from the same set (calendar.svg), for release dates.
export function CalendarIcon({ size = 16 }) {
  return (
    <svg className="up-cal" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4m10-4v4M3 10h18" />
    </svg>
  )
}
