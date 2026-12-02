// @mentions and "Watched with" tags.
//
// Review and comment text stays plain text. The database decides what an
// @username in it means: a trigger turns each @username of one of the
// author's friends into a mention (an immutable user id) when the text is
// saved, and removes mentions whose @username was edited out (see
// supabase/migrations/20261202020000_friend_tagging.sql). So saving a review
// or a comment needs nothing extra here; the autocomplete only helps type the
// right @username.
//
// To draw the links, get_mentions() says which @handles in a post are real
// mentions and who they point at. useMentions() loads them per post, batching
// the posts on a page into one request, and only for text that has an @ in it.
//
// Watched-with tags are separate from the text: set_watched_with() replaces
// who you watched a ranked movie with, and get_watched_with_for_user() gives a
// profile's "Watched with friends" row (both sides of each tag).

import { useEffect, useState } from 'react'
import { getMovie, getMovieByTmdbId, movieFromDb } from './localStore.js'
import { supabase } from './supabase.js'
import { subscribe as subscribeAccount, getState as getAccount } from './supabaseStore.js'

// The same pattern as public.mention_pattern() in the migration
// (tests/unit/mentionsSql.test.js checks they match): an @ not glued to a word
// before it, then a username (3-20 of A-Z a-z 0-9 _), not followed by another
// username character.
export const MENTION_PATTERN_SOURCE = '(?<![A-Za-z0-9_])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])'

// Most people one watched-with tag (or one post) can have.
export const MAX_TAGS = 10
// Suggestions shown at once.
export const MAX_SUGGESTIONS = 6

export const WATCHED_WITH_LOAD_ERROR = "Couldn't load who you watched this with. If you add people now, they will replace that list."
export const WATCHED_WITH_SAVE_ERROR = "Couldn't save who you watched this with. Check your connection and try again."
export const WATCHED_WITH_PROFILE_ERROR = "Couldn't load the movies watched with friends. Check your connection and try again."
export const NOT_FRIENDS = 'You can only tag friends. Someone you picked is no longer your friend.'
export const TOO_MANY_TAGS = `You can tag up to ${MAX_TAGS} friends.`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ------------------------------------------------------------------ text helpers (pure)

// The distinct @handles in a text, lowercased, in order of first appearance.
export function mentionHandles(text) {
  const seen = []
  for (const match of String(text ?? '').matchAll(new RegExp(MENTION_PATTERN_SOURCE, 'g'))) {
    const handle = match[1].toLowerCase()
    if (!seen.includes(handle)) seen.push(handle)
  }
  return seen
}

// Splits text into pieces for drawing: { text } for plain runs and
// { text, mention } for an @handle that is a real mention (mention is
// { userId, username, handle }). An @word that isn't a mention stays plain.
export function splitMentions(text, mentions) {
  const value = String(text ?? '')
  if (!mentions?.length || !value.includes('@')) return [{ text: value }]
  const byHandle = new Map(mentions.map((m) => [m.handle.toLowerCase(), m]))
  const parts = []
  let last = 0
  for (const match of value.matchAll(new RegExp(MENTION_PATTERN_SOURCE, 'g'))) {
    const mention = byHandle.get(match[1].toLowerCase())
    if (!mention) continue
    if (match.index > last) parts.push({ text: value.slice(last, match.index) })
    parts.push({ text: match[0], mention })
    last = match.index + match[0].length
  }
  if (last < value.length) parts.push({ text: value.slice(last) })
  return parts.length ? parts : [{ text: value }]
}

// The @word being typed at the caret, if any: { start, query } where start is
// the index of the @ and query what follows it (possibly empty).
export function activeMentionQuery(text, caret) {
  const before = String(text ?? '').slice(0, caret)
  const match = /(?<![A-Za-z0-9_])@([A-Za-z0-9_]{0,20})$/.exec(before)
  return match ? { start: match.index, query: match[1] } : null
}

// Replaces the @word from `start` to `caret` with "@username " and says where
// the caret goes. No second space when one already follows.
export function insertMention(text, start, caret, username) {
  const value = String(text ?? '')
  const after = value.slice(caret).replace(/^[A-Za-z0-9_]*/, '') // the rest of a half-typed word
  const space = after.startsWith(' ') || after.startsWith('\n') ? '' : ' '
  const inserted = `@${username}${space}`
  return { text: value.slice(0, start) + inserted + after, caret: start + inserted.length + (space ? 0 : 1) }
}

// Friends whose username matches what was typed after the @: starts-with
// matches first, then contains, each alphabetical. An empty query lists
// everyone. `exclude` is a list of user ids to leave out.
export function matchFriends(friends, query, exclude = []) {
  const q = String(query ?? '').toLowerCase()
  const skip = new Set(exclude)
  const pool = (friends ?? []).filter((f) => !skip.has(f.id))
  const byName = (a, b) => a.username.localeCompare(b.username)
  const starts = pool.filter((f) => f.username.toLowerCase().startsWith(q)).sort(byName)
  const contains = q ? pool.filter((f) => !f.username.toLowerCase().startsWith(q) && f.username.toLowerCase().includes(q)).sort(byName) : []
  return [...starts, ...contains].slice(0, MAX_SUGGESTIONS)
}

// ------------------------------------------------------------------ loading mentions

// key "review:<id>" / "comment:<id>" -> { text, list }
const cache = new Map()
let queue = null // { items: Map<key, { kind, id, resolvers: [] }> }

// A different viewer may see different mentions (a private author's friend),
// so logging in, out or switching users starts over.
let cacheUser = null
subscribeAccount?.(() => {
  const userId = getAccount()?.user?.id ?? null
  if (userId !== cacheUser) {
    cacheUser = userId
    cache.clear()
  }
})

// get_mentions rows -> { userId, username, handle }, grouped by post key.
function groupRows(rows) {
  const out = new Map()
  for (const row of rows ?? []) {
    const key = row.comment_id ? `comment:${row.comment_id}` : `review:${row.review_id}`
    if (!out.has(key)) out.set(key, [])
    out.get(key).push({ userId: row.user_id, username: row.username, handle: row.handle })
  }
  return out
}

async function flush() {
  const batch = queue
  queue = null
  const items = [...batch.items.values()]
  // get_mentions takes at most 100 ids of each kind.
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100)
    const reviewIds = chunk.filter((it) => it.kind === 'review').map((it) => it.id)
    const commentIds = chunk.filter((it) => it.kind === 'comment').map((it) => it.id)
    let grouped = new Map()
    let failed = false
    try {
      const { data, error } = await supabase.rpc('get_mentions', { p_review_ids: reviewIds, p_comment_ids: commentIds })
      if (error) failed = true
      else grouped = groupRows(data)
    } catch {
      failed = true
    }
    // A failed load just leaves the text without links.
    for (const it of chunk) it.resolvers.forEach((resolve) => resolve(failed ? null : grouped.get(`${it.kind}:${it.id}`) ?? []))
  }
}

// The mentions in one post. Batches calls made in the same tick into one
// request. Resolves to a list, or null when it couldn't be loaded.
export function loadMentions(kind, id) {
  if (!UUID.test(String(id ?? ''))) return Promise.resolve([])
  return new Promise((resolve) => {
    if (!queue) {
      queue = { items: new Map() }
      Promise.resolve().then(flush)
    }
    const key = `${kind}:${id}`
    if (!queue.items.has(key)) queue.items.set(key, { kind, id, resolvers: [] })
    queue.items.get(key).resolvers.push(resolve)
  })
}

// Forget what we know about a post (after it was edited here), so the next
// render loads it again.
export function forgetMentions(kind, id) {
  cache.delete(`${kind}:${id}`)
}

// The mentions in a review's text (kind 'review') or a comment ('comment'),
// for drawing links. [] until loaded, and for text with no @ in it (nothing
// is requested then). Loads again when the text changes (an edit).
export function useMentions(kind, id, text) {
  const key = `${kind}:${id}`
  const wanted = Boolean(id) && String(text ?? '').includes('@')
  const cached = cache.get(key)
  const fresh = cached && cached.text === text ? cached.list : null
  const [, setVersion] = useState(0)

  useEffect(() => {
    if (!wanted || fresh) return undefined
    let alive = true
    loadMentions(kind, id).then((list) => {
      if (list) cache.set(key, { text, list })
      if (alive) setVersion((v) => v + 1)
    })
    return () => {
      alive = false
    }
  }, [wanted, fresh, kind, id, key, text])

  return wanted ? fresh ?? [] : []
}

// ------------------------------------------------------------------ watched with

function tmdbIdOf(movieId) {
  const tmdbId = getMovie(movieId)?.tmdb_id
  if (!tmdbId) throw new Error(`Unknown movie: ${movieId}`)
  return tmdbId
}

const toTags = (rows) => (rows ?? []).map((row) => ({ id: row.user_id, username: row.username }))

// Who you watched a ranked movie with: [{ id, username }].
export async function fetchWatchedWith(movieId) {
  const { data, error } = await supabase.rpc('get_watched_with', { p_movie_id: tmdbIdOf(movieId) })
  if (error) throw new Error(WATCHED_WITH_LOAD_ERROR)
  return toTags(data)
}

// Replaces who you watched a ranked movie with. Returns the saved list.
// Throws an Error with a message the user can read.
export async function saveWatchedWith(movieId, userIds) {
  const ids = [...new Set(userIds)]
  if (ids.length > MAX_TAGS) throw new Error(TOO_MANY_TAGS)
  const { data, error } = await supabase.rpc('set_watched_with', { p_movie_id: tmdbIdOf(movieId), p_user_ids: ids })
  if (error) {
    if (error.message?.includes('not_friends')) throw new Error(NOT_FRIENDS)
    if (error.message?.includes('too_many_tags')) throw new Error(TOO_MANY_TAGS)
    console.error('saveWatchedWith failed', error)
    throw new Error(WATCHED_WITH_SAVE_ERROR)
  }
  return toTags(data)
}

// A profile's "Watched with friends" row: the movies `userId` watched with
// friends, whether they did the tagging or a friend tagged them. One entry per
// movie, newest tag first: [{ movie, friends: [{ id, username }], taggedAt }].
// The database only returns tags the reader is allowed to see (see
// 20261202040000_watched_with_profiles.sql), so a private profile you can't see
// gives an empty list, not an error.
export async function fetchWatchedWithForUser(userId) {
  const { data, error } = await supabase.rpc('get_watched_with_for_user', { p_user_id: userId })
  if (error) throw new Error(WATCHED_WITH_PROFILE_ERROR)
  return rowsToWatchedWith(data)
}

// Groups get_watched_with_for_user rows (one per movie and friend) by movie,
// keeping the order they came in (newest first).
export function rowsToWatchedWith(rows) {
  const byMovie = new Map()
  for (const row of rows ?? []) {
    let entry = byMovie.get(row.movie_id)
    if (!entry) {
      const movie = movieFromDb({ ...row, tmdb_id: row.movie_id }) || getMovieByTmdbId(row.movie_id)
      if (!movie) continue
      entry = { movie, friends: [], taggedAt: row.tagged_at }
      byMovie.set(row.movie_id, entry)
    }
    if (!entry.friends.some((f) => f.id === row.friend_id)) entry.friends.push({ id: row.friend_id, username: row.friend_username })
  }
  return [...byMovie.values()]
}

// Loads one profile's "Watched with friends" row. Same shape as
// useUserWatchlist: { status: 'idle' | 'loading' | 'ready' | 'error', items, retry }.
export function useWatchedWithFriends(userId) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState({ key: null, status: 'idle', items: [] })
  const key = `${userId}:${attempt}`

  useEffect(() => {
    if (!userId) return undefined
    let current = true
    fetchWatchedWithForUser(userId).then(
      (items) => current && setResult({ key, status: 'ready', items }),
      () => current && setResult({ key, status: 'error', items: [] }),
    )
    return () => {
      current = false
    }
  }, [userId, key])

  let state = result
  if (!userId) state = { status: 'idle', items: [] }
  else if (result.key !== key) state = { status: 'loading', items: [] }
  return { status: state.status, items: state.items, retry: () => setAttempt((n) => n + 1) }
}
