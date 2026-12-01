// Release dates, shared by the browser and the server (api/ imports it too,
// so no browser-only code here).
//
// A release date is TMDb's primary release date, "YYYY-MM-DD". A movie is
// upcoming while that date is after today's date in UTC; on the day itself it
// counts as released. get_popular_upcoming and the rankings trigger in
// 20261202031000_upcoming_bookmarks use the same rule.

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
