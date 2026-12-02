// Community leaderboard, computed in the database by get_leaderboard (see
// supabase/migrations). It's public: logged-out visitors can read it too.
//
// The database returns TMDb ids; the UI uses catalog ids like
// "dune-part-two-2024". We convert here, like supabaseStore.js does.

import { movieFromDb } from './localStore.js'
import { supabase } from './supabase.js'

// 'all' = every ranking ever (no time window).
export const PERIODS = ['weekly', 'monthly']
export const BOARD_PERIODS = ['all', 'monthly', 'weekly']
export const CATEGORIES = ['highest', 'watched']
export const LEADERBOARD_ERROR = "Couldn't load the leaderboard. Check your connection and try again."

// Turns get_leaderboard rows into the shape the page shows:
// { ...movie, score, rankers, rank }. Movies outside the catalog use the
// title, year and poster the database returns. Rows we can't build a movie
// for are skipped and the rest renumbered so ranks stay 1, 2, 3...
export function rowsToLeaderboard(rows) {
  const out = []
  for (const row of rows ?? []) {
    const movie = movieFromDb({ ...row, tmdb_id: row.movie_id })
    if (!movie) continue
    // The catalog movie keeps its own genres; others use the database's.
    const genres = movie.genres?.length ? movie.genres : Array.isArray(row.genres) ? row.genres : []
    out.push({ ...movie, genres, score: Number(row.score), rankers: Number(row.rankers), rank: out.length + 1 })
  }
  return out
}

// Leaderboard for a period ('all' | 'monthly' | 'weekly'), ordered by
// category: 'highest' = best community score, 'watched' = most users ranked
// it. genre (optional, e.g. 'Drama') limits the board to that genre, ranked
// within it. Throws an Error with a user-facing message if the request fails.
//
// p_genre is always sent (null = all genres). That pins the call to the
// four-argument get_leaderboard, the one that knows 'all': a database still on
// the older three-argument version answers with an error (shown with a retry)
// instead of quietly returning an empty All Time board.
// (20261202030000_leaderboard_all_time.)
export async function fetchLeaderboard(period = 'weekly', category = 'highest', limit = 10, genre = null) {
  if (!BOARD_PERIODS.includes(period)) throw new Error(`Unknown leaderboard period: ${period}`)
  if (!CATEGORIES.includes(category)) throw new Error(`Unknown leaderboard category: ${category}`)
  const args = { p_period: period, p_category: category, p_limit: limit, p_genre: genre || null }
  const { data, error } = await supabase.rpc('get_leaderboard', args)
  if (error) throw new Error(LEADERBOARD_ERROR)
  return rowsToLeaderboard(data)
}

// How the community ranks one movie this week and this month.
// Returns { weekly, monthly }, each { rank, score, rankers } or null when the
// movie isn't on that board. Looks at the top 100 (the database's maximum).
export async function fetchCommunityStats(id) {
  const boards = await Promise.all(PERIODS.map((period) => fetchLeaderboard(period, 'highest', 100)))
  const stats = {}
  PERIODS.forEach((period, i) => {
    const row = boards[i].find((r) => r.id === id)
    stats[period] = row ? { rank: row.rank, score: row.score, rankers: row.rankers } : null
  })
  return stats
}
