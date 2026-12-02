// Release dates, shared by the browser and the server (api/ imports it too,
// so no browser-only code here).
//
// A release date is TMDb's primary release date, "YYYY-MM-DD". A movie is
// upcoming while that date is after today's date in UTC; on the day itself it
// counts as released. get_popular_upcoming, the watchlist privacy policy and
// the rankings trigger (20261202031000 / 20261202032000 / 20261202033000) use
// the same rule.
//
// Why UTC and not the viewer's local date: the cutoff is the same line on the
// server, in the database and in every browser, so a movie is never "Not out
// yet" on screen while the database already accepts a ranking for it (or the
// reverse). The cost: the day flips at midnight UTC, which is 4 or 5 pm on the
// US East Coast and 4 pm in Seattle. From then until local midnight a movie
// releasing "tomorrow" (local) already counts as released: it leaves the
// Upcoming rail and Popular Upcoming and can be ranked a few hours early.
// In Asia/Australia it's the reverse: a movie stays "upcoming" for the first
// hours of its local release day. Using the local date only in the browser
// would make the screen disagree with the server, so it isn't done.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

// "YYYY-MM-DD" for a real calendar date, otherwise null ("", "2026-02-30",
// "TBA", null...).
export function cleanReleaseDate(value) {
  const match = ISO_DATE.exec(String(value ?? '').trim())
  if (!match) return null
  const [, y, m, d] = match.map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  return match[0]
}

// Today's date in UTC, "YYYY-MM-DD".
export function todayUtc(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10)
}

// True when the date (or a movie's release_date) is still to come.
export function isUpcoming(movieOrDate, now = Date.now()) {
  const raw = typeof movieOrDate === 'object' && movieOrDate !== null ? movieOrDate.release_date : movieOrDate
  const date = cleanReleaseDate(raw)
  return date !== null && date > todayUtc(now)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "Dec 19, 2026". The date is a calendar day, so it's never shifted by the
// viewer's time zone. null for anything that isn't a date.
export function formatReleaseDate(value) {
  const date = cleanReleaseDate(value)
  if (!date) return null
  const [y, m, d] = date.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y}`
}
