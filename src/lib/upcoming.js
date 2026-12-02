// Upcoming releases: the Home rail (from TMDb through /api/movies/upcoming)
// and Popular Upcoming (get_popular_upcoming, the most-bookmarked movies that
// aren't out yet). A bookmark is a watchlist entry; see setBookmark in
// watchlist.js and 20261202031000_upcoming_bookmarks.

import { movieFromDb } from './localStore.js'
import { isUpcoming } from './releaseDates.js'
import { supabase } from './supabase.js'

export const UPCOMING_ERROR = "Couldn't load upcoming movies. Check your connection and try again."
export const POPULAR_UPCOMING_ERROR = "Couldn't load Popular Upcoming. Check your connection and try again."
// The board's size (the database returns at most this many).
export const POPULAR_UPCOMING_MAX = 50

// Movies that aren't out yet, most popular first, as movie objects with
// release_date and backdrop_path. Anything that came out since the server
// answered (a cached answer) is dropped here too. Throws on failure.
export async function fetchUpcoming(now = Date.now()) {
  let body
  try {
    const response = await fetch('/api/movies/upcoming')
    body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || UPCOMING_ERROR)
  } catch {
    throw new Error(UPCOMING_ERROR)
  }
  const out = []
  const seen = new Set()
  for (const row of body.results ?? []) {
    const movie = movieFromDb(row)
    if (!movie || seen.has(movie.id) || !isUpcoming(row, now)) continue
    seen.add(movie.id)
    out.push(movie)
  }
  return out
}

// get_popular_upcoming rows -> { ...movie, bookmarks, rank }. Rows we can't
// build a movie for are skipped and the rest renumbered.
export function rowsToPopularUpcoming(rows, now = Date.now()) {
  const out = []
  for (const row of rows ?? []) {
    if (!isUpcoming(row, now)) continue
    const movie = movieFromDb({ ...row, tmdb_id: row.movie_id })
    if (!movie) continue
    const genres = movie.genres?.length ? movie.genres : Array.isArray(row.genres) ? row.genres : []
    out.push({ ...movie, genres, release_date: row.release_date, bookmarks: Number(row.bookmarks), rank: out.length + 1 })
  }
  return out
}

// The Popular Upcoming board: up to 50 movies, most bookmarks first (ties:
// earliest release, then TMDb id). Public, like the leaderboard. Throws an
// Error with a user-facing message on failure.
export async function fetchPopularUpcoming(limit = POPULAR_UPCOMING_MAX) {
  const { data, error } = await supabase.rpc('get_popular_upcoming', { p_limit: limit })
  if (error) throw new Error(POPULAR_UPCOMING_ERROR)
  return rowsToPopularUpcoming(data)
}
