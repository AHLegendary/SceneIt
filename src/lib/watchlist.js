// The watchlist: movies a user wants to watch later. Stored in the `watchlist`
// table (RLS: visible to whoever can see the owner's profile, writable only by
// the owner). This file has the queries and the signed-in user's own copy,
// kept in memory like the ranked list in supabaseStore.js.

import { getMovieByTmdbId, movieFromDb } from './localStore.js'
import { ensureSaved, getState as getAccount, requireFreshSession, subscribe as subscribeAccount } from './supabaseStore.js'
import { supabase } from './supabase.js'

export const LOAD_ERROR = "Couldn't load the watchlist. Check your connection and try again."
export const SAVE_ERROR = "Couldn't save to your watchlist. Check your connection and try again."
export const REMOVE_ERROR = "Couldn't remove that movie. Check your connection and try again."

// Turns watchlist rows ({ movie_id, movies: {...} }) into movie objects, in
// row order. Rows we can't build a movie for are skipped. A movie already
// known keeps its object and picks up the stored release date.
export function rowsToMovies(rows) {
  return (rows ?? [])
    .map((row) => movieFromDb({ ...row.movies, tmdb_id: row.movie_id }) || getMovieByTmdbId(row.movie_id))
    .filter(Boolean)
}

// A user's watchlist, most recently added first. Same visibility rules as
// their ranked list: a private non-friend gets an empty list, not an error.
// Each movie carries its release_date, so upcoming ones can be told apart
// (an upcoming bookmark is a watchlist entry; see upcoming.js).
export async function fetchWatchlist(userId) {
  const { data, error } = await supabase
    .from('watchlist')
    .select('movie_id, movies(tmdb_id, title, year, poster_path, genres, overview, release_date)')
    .eq('user_id', userId)
    .order('added_at', { ascending: false })
  if (error) throw error
  return rowsToMovies(data)
}

// ------------------------------------------------------------------ my watchlist

// Bookmark requests in flight, newest per movie: tmdb_id -> { seq, movie, saved }.
// An older request that fails can't undo a newer one, and a reload shows them
// as requested until they finish.
const latest = new Map()
let requestSeq = 0

// status: 'idle' (signed out) | 'loading' | 'ready' | 'error'
// version: bumped each time the list is (re)loaded from the database, so
// screens that show totals (Popular Upcoming) know when a change has landed.
let state = { userId: null, status: 'idle', movies: [], version: 0 }
const listeners = new Set()

function setState(patch) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getWatchlist() {
  return state
}

export async function loadWatchlist() {
  const userId = state.userId
  if (!userId) return
  try {
    let movies = await fetchWatchlist(userId)
    // Bookmarks still being saved or removed keep showing as requested.
    for (const { movie, saved } of latest.values()) movies = withMovie(movies, movie, saved)
    if (state.userId === userId) setState({ status: 'ready', movies, version: state.version + 1 })
  } catch {
    if (state.userId === userId) setState({ status: 'error' })
  }
}

// Follows login state: load on login, clear on logout.
function syncUser() {
  const userId = getAccount().user?.id ?? null
  if (userId === state.userId) return
  latest.clear()
  setState({ userId, status: userId ? 'loading' : 'idle', movies: [] })
  loadWatchlist()
}
subscribeAccount(syncUser)
syncUser()

// Adds a movie (a movie object with a tmdb_id). Adding one that's already
// there is fine. Throws an Error with a user-facing message on failure.
export async function addToWatchlist(movie) {
  if (!state.userId) throw new Error('Log in to save movies.')
  await requireFreshSession()
  try {
    await ensureSaved(movie)
  } catch (cause) {
    console.error('Saving the movie before adding it to the watchlist failed:', cause)
    throw new Error(SAVE_ERROR)
  }
  const { error } = await supabase.from('watchlist').insert({ user_id: state.userId, movie_id: movie.tmdb_id })
  // 23505: already on the list (double click, or another tab).
  if (error && error.code !== '23505') throw new Error(SAVE_ERROR)
  await loadWatchlist()
}

export async function removeFromWatchlist(movie) {
  if (!state.userId) throw new Error('Log in to change your watchlist.')
  const { error } = await supabase.from('watchlist').delete().eq('user_id', state.userId).eq('movie_id', movie.tmdb_id)
  if (error) throw new Error(REMOVE_ERROR)
  await loadWatchlist()
}

// ------------------------------------------------------------------ bookmarks


function withMovie(movies, movie, saved) {
  const rest = movies.filter((m) => m.id !== movie.id)
  return saved ? [movie, ...rest] : rest
}

export function isOnWatchlist(movie) {
  return state.movies.some((m) => m.id === movie?.id)
}

// The bookmark on upcoming cards and the leaderboard: saves (saved = true) or
// removes the movie at once on screen, then in the database. Saving twice or
// removing something that isn't there is fine. If the request fails, the
// bookmark goes back to how it was and this throws an Error with a
// user-facing message. Every screen reading useMyWatchlist() follows along.
export async function setBookmark(movie, saved) {
  if (!state.userId) throw new Error(saved ? 'Log in to save movies.' : 'Log in to change your watchlist.')
  const userId = state.userId
  const seq = ++requestSeq
  latest.set(movie.tmdb_id, { seq, movie, saved })
  const was = isOnWatchlist(movie)
  setState({ movies: withMovie(state.movies, movie, saved) })
  try {
    if (saved) {
      await requireFreshSession()
      try {
        await ensureSaved(movie)
      } catch (cause) {
        console.error('Saving the movie before bookmarking it failed:', cause)
        throw new Error(SAVE_ERROR)
      }
      const { error } = await supabase.from('watchlist').insert({ user_id: userId, movie_id: movie.tmdb_id })
      if (error && error.code !== '23505') throw new Error(SAVE_ERROR)
    } else {
      const { error } = await supabase.from('watchlist').delete().eq('user_id', userId).eq('movie_id', movie.tmdb_id)
      if (error) throw new Error(REMOVE_ERROR)
    }
  } catch (error) {
    if (state.userId === userId && latest.get(movie.tmdb_id)?.seq === seq) {
      setState({ movies: withMovie(state.movies, movie, was) })
    }
    throw error instanceof Error && error.message ? error : new Error(saved ? SAVE_ERROR : REMOVE_ERROR)
  } finally {
    if (latest.get(movie.tmdb_id)?.seq === seq) latest.delete(movie.tmdb_id)
  }
  // Settle on what the database has (newest first, release dates).
  if (state.userId === userId && !latest.has(movie.tmdb_id)) await loadWatchlist()
}
