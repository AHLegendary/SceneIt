// An in-memory stand-in for everything outside the browser, for integration tests:
//
//   * Supabase: auth, the tables the app reads and writes (with the same row
//     level security rules as supabase/migrations), and the SQL functions the
//     app calls (save_ranking, remove_ranking, get_friendships,
//     send_friend_request, search_users, get_leaderboard). Storage too, for
//     profile pictures.
//   * The network: fetch() sends /api/* requests to the REAL handlers in api/
//     (through the same router the dev server uses) and TMDb requests to a
//     fake TMDb.
//
// What this can't check is the real SQL and RLS. The functions below are ports
// of the migrations, and fakeBackend.test.js pins them to the behaviour the
// migrations document. Real database tests would need `supabase test db`.
//
// Usage: see harness.js. Seed data with addUser / addFriendship / seedList,
// break things with the fail* methods, and look at what happened in `calls`.

import MOVIES from '../../../src/data/movies.json'
import { resolveRoute } from '../../../scripts/vite-api-plugin.js'

export const SUPABASE_URL = 'https://fake-project.supabase.co'
export const PUBLISHABLE_KEY = 'sb_publishable_fake'
export const SERVICE_KEY = 'sb_secret_fake'
export const TMDB_TOKEN = 'tmdb-test-token'
export const OMDB_KEY = 'omdb-test-key'

const CATEGORY_ORDER = { loved: 0, okay: 1, meh: 2 }
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/
// public.mention_pattern() (20261202020000_friend_tagging.sql).
export const MENTION_PATTERN = '(?<![A-Za-z0-9_])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])'
export const MAX_MENTIONS = 10
// public.report_cooldown() in 20261120000000_moderation_v2_reports.sql.
export const REPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
// public.rate_limit_config() in 20261121000000_rate_limits.sql. tests/unit/rateLimitsSql.test.js
// fails if these numbers and the migration's drift apart.
export const RATE_LIMITS = {
  report: { burst: 10, burstMs: 5 * MINUTE, daily: 30, dailyMs: 24 * HOUR },
  comment: { burst: 10, burstMs: 1 * MINUTE, daily: 200, dailyMs: 24 * HOUR },
  review: { burst: 20, burstMs: 5 * MINUTE, daily: 100, dailyMs: 24 * HOUR },
}
// The table each kind of post goes into (the a_rate_limit trigger sits on all three).
const RATE_LIMITED_TABLES = { reports: 'report', review_comments: 'comment', reviews: 'review' }

// ------------------------------------------------------------------ helpers

const clone = (value) => (value === undefined ? undefined : structuredClone(value))

function pgError(message, code, extra = {}) {
  return { message, code, ...extra }
}

// Splits "a, b, movies(x, y)" on commas that aren't inside parentheses.
function splitTopLevel(text) {
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of text) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

// PostgREST ilike pattern -> RegExp. "\x" is a literal x, "%" any run, "_" any one character.
function likeToRegExp(pattern) {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '\\' && i + 1 < pattern.length) source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    else if (ch === '%') source += '.*'
    else if (ch === '_') source += '.'
    else source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`, 'is')
}

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(Object.entries(headers)),
    json: async () => clone(body),
    text: async () => JSON.stringify(body),
  }
}

// ------------------------------------------------------------------ backend

export class FakeBackend {
  constructor() {
    this.seq = 0
    this.tick = 0
    this.skew = 0 // added by advanceTime(), so tests can move the database clock forward
    this.users = [] // { id, email, password, username, confirmed }
    this.profiles = [] // { id, username, bio, pronouns, is_public, created_at }
    this.movies = [] // the `movies` table
    this.rankings = [] // { user_id, movie_id, position, category, created_at, updated_at }
    this.watchlist = [] // { user_id, movie_id, added_at }
    this.movie_ratings = [] // cache of OMDb scores: { tmdb_id, imdb_id, imdb, imdb_votes, rt, checked_at }
    this.omdbUsage = new Map() // OMDb lookups taken from the daily budget, by UTC day (omdb_usage)
    this.friendships = [] // { requester_id, addressee_id, status, created_at }
    this.reviews = [] // { id, user_id, movie_id, body, is_spoiler, created_at, updated_at, hidden_at, hidden_by, hidden_reason }
    this.review_comments = [] // { id, review_id, user_id, parent_id, body, created_at, updated_at, hidden_at, hidden_by, hidden_reason }
    this.reports = [] // { id, reporter_id, target_type, target_id, reason, created_at, target_user_id, review_id, target_body, status, resolved_by, resolved_at }
    this.review_likes = [] // { review_id, user_id, created_at } (20261201000000_community_likes_search)
    this.comment_likes = [] // { comment_id, user_id, created_at }
    this.blends = [] // { id, owner_id, name, created_at }
    this.blend_members = [] // { blend_id, user_id, joined_at }
    this.blend_invites = [] // { id, blend_id, inviter_id, invitee_id, status, created_at, expires_at }
    this.rate_limit_events = [] // { user_id, kind, created_at }: only the rate limit trigger touches it
    this.notifications = [] // { id, recipient_id, actor_id, type, review_id, comment_id, blend_invite_id, movie_id, created_at, seen_at, read_at }
    // 20261202020000_friend_tagging.sql
    this.mentions = [] // { id, author_id, mentioned_id, review_id, comment_id, handle, created_at, removed_at }
    this.watched_with = [] // { user_id, movie_id, friend_id, created_at, removed_at }
    this.buckets = new Map()
    this.files = new Map()
    this.validTokens = new Set()
    this.tokenSeq = 0

    // Supabase behaviour switches.
    this.confirmEmails = false // sign-up returns no session until the email is confirmed
    this.hideExistingEmails = false // sign-up with a used email "succeeds" with no identities
    this.failRefresh = false // refreshSession() fails (a dead refresh token)

    this.initialUserId = null // logged in when the browser client starts
    this.browser = null // the client the app's supabase.js created
    this.calls = [] // log of everything that happened: [{ key, args }]
    this.failures = [] // injected failures, see fail*()
    this.holds = [] // gates, see hold()
    this.clockBase = Date.now()
    this.closed = false // set after a test ends: late requests never answer

    this.tmdb = { movies: [], people: [], trending: [], upcoming: [], recommendations: new Map(), providers: new Map(), videos: new Map(), down: false, failing: new Set() }
    // OMDb: payloads by IMDb id, plus switches for a dead service and a used-up daily limit.
    this.omdb = { ratings: new Map(), down: false, limitReached: false }
    this.seedCatalogMovies()

    this.fetch = this.fetch.bind(this)
  }

  // ---------------------------------------------------------------- time

  // Strictly increasing timestamps, so "newest first" is deterministic.
  // This is the fake's now(): every timestamp the "database" writes or compares
  // (created_at, resolved_at, the report cooldown, invite expiry) goes through it.
  now() {
    this.tick += 1
    return new Date(this.clockBase + this.tick + this.skew).toISOString()
  }

  // The same clock, in milliseconds, without ticking.
  nowMs() {
    return this.clockBase + this.tick + this.skew
  }

  // Moves the database clock forward, e.g. backend.advanceTime(24 * 60 * 60 * 1000)
  // for "a day later". Rows already written keep their old timestamps.
  advanceTime(ms) {
    this.skew += ms
  }

  // ISO timestamp `days` ago, for ranking old rows into the leaderboard windows.
  daysAgo(days) {
    return new Date(Date.now() - days * 86400000).toISOString()
  }

  id() {
    this.seq += 1
    return `00000000-0000-4000-8000-${String(this.seq).padStart(12, '0')}`
  }

  // ---------------------------------------------------------------- seeding

  // The shared `movies` table starts with the app's catalog, like seed.sql.
  seedCatalogMovies() {
    for (const m of MOVIES) {
      this.movies.push({
        tmdb_id: m.tmdb_id,
        title: m.title,
        year: m.year,
        poster_path: m.poster_path ?? null,
        genres: m.genres ?? [],
        overview: m.overview ?? '',
      })
    }
  }

  catalog(id) {
    const movie = MOVIES.find((m) => m.id === id)
    if (!movie) throw new Error(`Not a catalog movie: ${id}`)
    return movie
  }

  // A movie that isn't in the catalog (what live search finds). Adds it to the
  // fake TMDb (search, details) and, with { saved: true }, to the movies table.
  // release_date: TMDb's primary release date (default June 1 of `year`).
  // upcoming: also listed by TMDb's /movie/upcoming (in the order added).
  addTmdbMovie({ id, title, year = 2020, release_date = `${year}-06-01`, genres = ['Drama'], overview = `${title} overview.`, runtime = 100, director = 'Jane Director', cast = ['Actor One', 'Actor Two'], saved = false, trending = false, upcoming = false, poster_path = `/p${id}.jpg`, vote_average = 7.5, vote_count = 5000, imdb_id = null } = {}) {
    const raw = {
      id,
      title,
      release_date,
      poster_path,
      backdrop_path: `/b${id}.jpg`,
      genre_ids: [],
      genres: genres.map((name, i) => ({ id: i + 1, name })),
      overview,
      runtime,
      imdb_id,
      tagline: `The tagline of ${title}`,
      vote_average,
      vote_count,
      adult: false,
      credits: {
        crew: [{ job: 'Director', name: director }],
        cast: cast.map((name, order) => ({ name, order })),
      },
    }
    this.tmdb.movies.push(raw)
    if (trending) this.tmdb.trending.push(raw)
    if (upcoming) this.tmdb.upcoming.push(raw)
    if (saved) this.movies.push({ tmdb_id: id, title, year, poster_path, genres, overview, release_date: release_date || null })
    return raw
  }

  // What OMDb knows about an IMDb id. Pass null for a score OMDb doesn't have: it says "N/A".
  addOmdbScores(imdbId, { imdb = 7.8, votes = 123456, rt = 88 } = {}) {
    const ratings = [{ Source: 'Internet Movie Database', Value: `${imdb ?? 0}/10` }]
    if (rt !== null) ratings.push({ Source: 'Rotten Tomatoes', Value: `${rt}%` })
    this.omdb.ratings.set(imdbId, {
      Response: 'True',
      imdbID: imdbId,
      imdbRating: imdb === null ? 'N/A' : Number(imdb).toFixed(1),
      imdbVotes: votes === null ? 'N/A' : votes.toLocaleString('en-US'),
      Ratings: ratings,
    })
  }

  // Makes catalog movies show up in live search (the fake TMDb only knows what it's told about).
  tmdbKnows(...catalogIds) {
    for (const id of catalogIds) this.tmdb.movies.push(this.rawFromCatalog(id, { genres: (this.catalog(id).genres ?? []).map((name) => ({ name })) }))
  }

  // What TMDb recommends for a seed movie (TMDb ids of movies added with addTmdbMovie
  // or, for catalog movies, raw objects built from the catalog).
  setTmdbRecommendations(seedTmdbId, rawMovies) {
    this.tmdb.recommendations.set(seedTmdbId, rawMovies)
  }

  // Where TMDb says a movie can be watched in the US: { flatrate, rent, buy, link } as TMDb sends them.
  setWatchProviders(tmdbId, us) {
    this.tmdb.providers.set(tmdbId, us)
  }

  // TMDb's video list for a movie (/movie/{id}/videos results), e.g.
  // [{ key: 'abcdefghijk', site: 'YouTube', type: 'Trailer', official: true, iso_639_1: 'en', name: 'Official Trailer' }].
  setTmdbVideos(tmdbId, results) {
    this.tmdb.videos.set(tmdbId, results)
  }

  // An actor TMDb knows, with the movies (from addTmdbMovie) they appear in.
  addTmdbPerson({ id, name, department = 'Acting', movies = [], profile_path = `/person${id}.jpg`, popularity = 10 }) {
    this.tmdb.people.push({ id, name, known_for_department: department, profile_path, adult: false, popularity, credits: movies })
  }

  rawFromCatalog(id, extra = {}) {
    const m = this.catalog(id)
    return { id: m.tmdb_id, title: m.title, release_date: `${m.year}-01-01`, poster_path: m.poster_path, genre_ids: [], overview: m.overview, vote_average: 8, vote_count: 10000, adult: false, ...extra }
  }

  addUser({ username, email = `${username.toLowerCase()}@example.com`, password = 'password123', is_public = true, bio = null, pronouns = null, confirmed = true, is_moderator = false } = {}) {
    const id = this.id()
    const user = { id, email, password, username, confirmed }
    this.users.push(user)
    this.profiles.push({ id, username, bio, pronouns, is_public, is_moderator, created_at: this.now() })
    return user
  }

  addFriendship(a, b, status = 'accepted') {
    const row = { requester_id: a.id, addressee_id: b.id, status, created_at: this.now() }
    this.friendships.push(row)
    this.onFriendshipInserted(row)
  }

  // A blend owned by `owner` with these other members already joined. Returns its id.
  // Seeding skips create_blend's checks (15 rankings, friends only, 5 members).
  addBlend(owner, members = []) {
    const id = this.id()
    this.blends.push({ id, owner_id: owner.id, name: null, created_at: this.now() })
    for (const user of [owner, ...members]) this.blend_members.push({ blend_id: id, user_id: user.id, joined_at: this.now() })
    return id
  }

  // An invite to a seeded blend, as invite_to_blend would insert it (the
  // trigger notifies the invitee). Returns the invite row.
  addBlendInvite(blendId, inviter, invitee, { status = 'pending', expiresAt } = {}) {
    const stamp = this.now()
    const invite = {
      id: this.id(),
      blend_id: blendId,
      inviter_id: inviter.id,
      invitee_id: invitee.id,
      status,
      created_at: stamp,
      expires_at: expiresAt ?? new Date(Date.now() + 7 * 86400000).toISOString(),
    }
    this.blend_invites.push(invite)
    this.onBlendInviteInserted(invite)
    return invite
  }

  // Accept, decline or expire an invite (what respond_to_blend_invite and the
  // blend-full trigger do to the row). The trigger marks its notification read.
  setBlendInviteStatus(invite, status) {
    invite.status = status
    this.onBlendInviteStatusChanged(invite)
  }

  // Ranks movies for a user, in order, each into its category (default 'loved').
  // entries: catalog ids, or { movie, category, tied, createdAt }.
  seedList(user, entries) {
    for (const entry of entries) {
      const { movie, category = 'loved', tied = false, createdAt } = typeof entry === 'string' || typeof entry === 'number' ? { movie: entry } : entry
      const tmdbId = typeof movie === 'number' ? movie : this.catalog(movie).tmdb_id
      const tiersInCategory = new Set(this.rankings.filter((r) => r.user_id === user.id && r.category === category).map((r) => r.position)).size
      this.saveRanking(user.id, tmdbId, category, tied ? Math.max(0, tiersInCategory - 1) : tiersInCategory, tied)
      if (createdAt) {
        const row = this.rankings.find((r) => r.user_id === user.id && r.movie_id === tmdbId)
        row.created_at = createdAt
      }
    }
  }

  // A user's list as [[catalogId or tmdb id, ...], ...] best first (one array per tier).
  listOf(user) {
    const byPosition = new Map()
    for (const r of this.rankings.filter((row) => row.user_id === user.id)) {
      if (!byPosition.has(r.position)) byPosition.set(r.position, [])
      byPosition.get(r.position).push(r)
    }
    return [...byPosition.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, rows]) => rows.map((r) => MOVIES.find((m) => m.tmdb_id === r.movie_id)?.id ?? `tmdb-${r.movie_id}`))
  }

  rankingOf(user, tmdbId) {
    return this.rankings.find((r) => r.user_id === user.id && r.movie_id === tmdbId) ?? null
  }

  profileOf(user) {
    return this.profiles.find((p) => p.id === user.id)
  }

  // Start the browser already logged in as `user` (a saved session).
  signInAs(user) {
    this.initialUserId = user.id
  }

  // ---------------------------------------------------------------- failures and gates

  // Keys: 'rpc:<name>', 'from:<table>:<select|insert|update|delete|upsert>',
  // 'auth:<method>', and for the network 'GET /api/movies/search'.
  // error: for Supabase, { message, status?, code? } or a string; for the
  // network, { status, body } or { network: true }.
  // `cols` (a RegExp) limits the failure to calls whose select() columns match
  // it, for when two queries hit the same table and only one should break.
  fail(key, error = 'Something broke', { times = Infinity, cols = null } = {}) {
    this.failures.push({ key, error, times, cols })
  }

  failRpc(name, error, opts) {
    this.fail(`rpc:${name}`, error, opts)
  }

  failQuery(table, op, error, opts) {
    this.fail(`from:${table}:${op}`, error, opts)
  }

  failAuth(method, error, opts) {
    this.fail(`auth:${method}`, error, opts)
  }

  // Make a network request fail: { status: 500 } for an error response, or
  // { network: true } for no response at all.
  failApi(request, error = { status: 500, body: { error: 'Boom' } }, opts) {
    this.fail(request, error, opts)
  }

  // Called when a test ends. Anything still in flight just never resolves.
  close() {
    this.closed = true
  }

  async whileOpen() {
    if (this.closed) await new Promise(() => {})
  }

  tmdbDown() {
    this.tmdb.down = true
  }

  takeFailure(key, info = {}) {
    const failure = this.failures.find((f) => f.key === key && f.times > 0 && (!f.cols || f.cols.test(info.cols ?? '')))
    if (!failure) return null
    failure.times -= 1
    return failure.error
  }

  // Pauses the next call with this key until release() is called, to look at loading states.
  hold(key) {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    this.holds.push({ key, gate })
    return { release }
  }

  async gate(key) {
    const at = this.holds.findIndex((h) => h.key === key)
    if (at === -1) return
    const [{ gate }] = this.holds.splice(at, 1)
    await gate
  }

  log(key, args) {
    this.calls.push({ key, args })
  }

  callsTo(key) {
    return this.calls.filter((c) => c.key === key)
  }

  // ---------------------------------------------------------------- auth

  makeSession(user) {
    this.tokenSeq += 1
    const access_token = `at-${user.id}-${this.tokenSeq}`
    this.validTokens.add(access_token)
    return {
      access_token,
      refresh_token: `rt-${user.id}`,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: user.id, email: user.email, user_metadata: { username: user.username } },
    }
  }

  // Makes every access token issued so far invalid on the server (but the
  // browser still holds them): what an expired token looks like.
  invalidateTokens(user) {
    for (const token of [...this.validTokens]) if (token.startsWith(`at-${user.id}-`)) this.validTokens.delete(token)
  }

  userByToken(token) {
    if (!this.validTokens.has(token)) return null
    const id = /^at-(.+)-\d+$/.exec(token)?.[1]
    return this.users.find((u) => u.id === id) ?? null
  }

  // ---------------------------------------------------------------- row level security

  areFriends(a, b) {
    return this.friendships.some(
      (f) => f.status === 'accepted' && ((f.requester_id === a && f.addressee_id === b) || (f.requester_id === b && f.addressee_id === a)),
    )
  }

  canView(uid, target) {
    return target === uid || Boolean(this.profiles.find((p) => p.id === target)?.is_public) || (uid !== null && this.areFriends(uid, target))
  }

  // ---------------------------------------------------------------- SQL functions

  today() {
    return new Date().toISOString().slice(0, 10)
  }

  omdbUsageToday() {
    return this.omdbUsage.get(this.today()) ?? 0
  }

  // Pretend `calls` lookups have already been taken today.
  setOmdbUsage(calls) {
    this.omdbUsage.set(this.today(), calls)
  }

  // Port of claim_omdb_call in 20261108000100_omdb_budget.sql: one atomic step.
  claimOmdbCall(limit) {
    if (limit < 1) return false
    const used = this.omdbUsageToday()
    if (used >= limit) return false
    this.setOmdbUsage(used + 1)
    return true
  }

  // Port of save_ranking in 20261103000000_ranking_categories.sql.
  saveRanking(uid, movieId, category, position, tied = false) {
    if (!uid) throw pgError('Not signed in', '28000')
    if (!(category in CATEGORY_ORDER)) throw pgError('Category must be loved, okay or meh', '22023')
    if (position === null || position === undefined || position < 0) throw pgError('Position must be 0 or more', '22023')
    if (!this.movies.some((m) => m.tmdb_id === movieId)) {
      throw pgError('insert or update on table "rankings" violates foreign key constraint "rankings_movie_id_fkey"', '23503')
    }
    // The rankings_require_released trigger (20261202031000): no new ranking
    // before release; reranking one you already have is fine (20261202033000).
    const release = this.movies.find((m) => m.tmdb_id === movieId)?.release_date
    const reranking = this.rankings.some((r) => r.user_id === uid && r.movie_id === movieId)
    if (release && release > this.todayUtc() && !reranking) throw pgError("This movie isn't out yet. You can rank it after it's released.", '23514')

    const mine = () => this.rankings.filter((r) => r.user_id === uid)
    let firstRanked = null
    const existing = this.rankings.findIndex((r) => r.user_id === uid && r.movie_id === movieId)
    if (existing !== -1) {
      const [old] = this.rankings.splice(existing, 1)
      firstRanked = old.created_at
      if (!mine().some((r) => r.position === old.position)) {
        for (const r of mine()) if (r.position > old.position) r.position -= 1
      }
    }

    const distinct = (rows) => new Set(rows.map((r) => r.position)).size
    const offsetTiers = distinct(mine().filter((r) => CATEGORY_ORDER[r.category] < CATEGORY_ORDER[category]))
    const categoryTiers = distinct(mine().filter((r) => r.category === category))
    const localPos = Math.min(position, categoryTiers)
    const at = offsetTiers + localPos

    if (!(tied && localPos < categoryTiers)) {
      for (const r of mine()) if (r.position >= at) r.position += 1
    }
    const stamp = this.now()
    this.rankings.push({ user_id: uid, movie_id: movieId, position: at, category, created_at: firstRanked ?? stamp, updated_at: stamp })
  }

  // Port of remove_ranking (init migration, replaced in
  // 20261113000000_reviews_comments_reports.sql: it also deletes the review).
  removeRanking(uid, movieId) {
    if (!uid) throw pgError('Not signed in', '28000')
    const at = this.rankings.findIndex((r) => r.user_id === uid && r.movie_id === movieId)
    if (at === -1) return
    const [old] = this.rankings.splice(at, 1)
    if (!this.rankings.some((r) => r.user_id === uid && r.position === old.position)) {
      for (const r of this.rankings) if (r.user_id === uid && r.position > old.position) r.position -= 1
    }
    this.deleteReviews((r) => r.user_id === uid && r.movie_id === movieId)
    // rankings_drop_watched_with (deferred: only when the ranking is really gone).
    this.watched_with = this.watched_with.filter((w) => !(w.user_id === uid && w.movie_id === movieId))
  }

  // Deletes reviews and, like the foreign keys do, their comments.
  deleteReviews(test) {
    const gone = new Set(this.reviews.filter(test).map((r) => r.id))
    this.reviews = this.reviews.filter((r) => !gone.has(r.id))
    const goneComments = new Set(this.review_comments.filter((c) => gone.has(c.review_id)).map((c) => c.id))
    this.review_comments = this.review_comments.filter((c) => !gone.has(c.review_id))
    // on delete cascade
    this.review_likes = this.review_likes.filter((l) => !gone.has(l.review_id))
    this.comment_likes = this.comment_likes.filter((l) => !goneComments.has(l.comment_id))
    this.mentions = this.mentions.filter((m) => !gone.has(m.review_id))
  }

  // Port of is_moderator() in 20261119000000_moderation_hidden.sql.
  isModerator(uid) {
    return uid !== null && uid !== undefined && Boolean(this.profiles.find((p) => p.id === uid)?.is_moderator)
  }

  // The hidden clause of the reviews / review_comments select policies: a
  // hidden row is only for its author and moderators.
  canSeeHidden(uid, row) {
    return !row.hidden_at || (uid !== null && row.user_id === uid) || this.isModerator(uid)
  }

  // The select policies of reviews and review_comments (as amended in
  // 20261119000000_moderation_hidden.sql).
  reviewVisible(uid, review) {
    return this.canView(uid, review.user_id) && this.canSeeHidden(uid, review)
  }

  commentVisible(uid, comment) {
    const review = this.reviews.find((r) => r.id === comment.review_id)
    return Boolean(review) && this.reviewVisible(uid, review) && this.canSeeHidden(uid, comment)
  }

  // ---------------------------------------------------------------- rate limits
  // Port of enforce_rate_limit (BEFORE INSERT trigger a_rate_limit on reports,
  // review_comments and reviews, 20261121000000_rate_limits.sql). Counts the
  // caller's earlier events in the burst and daily windows, refuses when either
  // is full, otherwise records this one and clears out events older than the
  // daily window. Returns the recorded event so a failed statement can take it
  // back (like the rollback of the real transaction), or null when nobody is
  // signed in (not limited).
  takeRateLimit(uid, kind) {
    if (uid === null || uid === undefined) return null
    const limit = RATE_LIMITS[kind]
    const now = this.nowMs()
    const mine = this.rate_limit_events.filter((e) => e.user_id === uid && e.kind === kind && new Date(e.created_at).getTime() > now - limit.dailyMs)
    const inBurst = mine.filter((e) => new Date(e.created_at).getTime() > now - limit.burstMs).length
    if (inBurst >= limit.burst || mine.length >= limit.daily) throw pgError('rate_limited', 'P0001')
    const event = { user_id: uid, kind, created_at: this.now() }
    this.rate_limit_events.push(event)
    const kept = this.rate_limit_events.filter((e) => !(e.user_id === uid && e.kind === kind && new Date(e.created_at).getTime() <= now - limit.dailyMs))
    this.rate_limit_events.splice(0, this.rate_limit_events.length, ...kept)
    return event
  }

  // Test helper: records `count` events for `user` just now (default: exactly
  // the burst limit), so their next post is the one that gets refused.
  useUpRateLimit(user, kind, count = RATE_LIMITS[kind].burst) {
    for (let i = 0; i < count; i += 1) this.rate_limit_events.push({ user_id: user.id, kind, created_at: this.now() })
  }

  // ---------------------------------------------------------------- moderation
  // Ports of get_reports and moderate_content (20261119000000_moderation_hidden.sql).

  requireModerator(uid) {
    if (!this.isModerator(uid)) throw pgError('not_moderator', '42501')
  }

  getReports(uid, { status = 'open', limit = 50, offset = 0 } = {}) {
    this.requireModerator(uid)
    if (!['open', 'dismissed', 'hidden', 'resolved'].includes(status)) throw pgError('Status must be open, dismissed, hidden or resolved', '22023')
    const cap = Math.min(Math.max(limit ?? 50, 1), 200)
    const skip = Math.max(offset ?? 0, 0)
    const name = (id) => this.profiles.find((p) => p.id === id)?.username ?? null

    const groups = new Map()
    for (const rp of this.reports) {
      if (!(rp.status === status || (status === 'resolved' && rp.status !== 'open'))) continue
      const key = `${rp.target_type}:${rp.target_id}:${rp.status}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(rp)
    }
    const rows = [...groups.values()].map((list) => {
      const byDate = [...list].sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0))
      const first = byDate[0]
      const resolved = [...list].filter((r) => r.resolved_at).sort((x, y) => (x.resolved_at < y.resolved_at ? 1 : -1))
      const review = this.reviews.find((r) => r.id === first.review_id)
      const target = first.target_type === 'review' ? review : this.review_comments.find((c) => c.id === first.target_id)
      return {
        target_type: first.target_type,
        target_id: first.target_id,
        review_id: first.review_id,
        review_author_username: review ? name(review.user_id) : null,
        target_author_username: name(first.target_user_id),
        target_body: first.target_body,
        current_body: target ? target.body : null,
        is_deleted: !target,
        is_hidden: Boolean(target?.hidden_at),
        report_count: list.length,
        // Every report on this target, any status (20261120000000).
        total_report_count: this.reports.filter((r) => r.target_type === first.target_type && r.target_id === first.target_id).length,
        total_reporter_count: new Set(this.reports.filter((r) => r.target_type === first.target_type && r.target_id === first.target_id).map((r) => r.reporter_id)).size,
        reports: byDate.map((r) => ({ reason: r.reason, reporter: name(r.reporter_id), created_at: r.created_at })),
        status: first.status,
        resolved_by_username: resolved[0] ? name(resolved[0].resolved_by) : null,
        resolved_at: resolved[0]?.resolved_at ?? null,
        last_reported_at: byDate[byDate.length - 1].created_at,
      }
    })
    rows.sort((x, y) => (x.last_reported_at < y.last_reported_at ? 1 : x.last_reported_at > y.last_reported_at ? -1 : x.target_id < y.target_id ? -1 : 1))
    return clone(rows.slice(skip, skip + cap))
  }

  moderateContent(uid, type, id, action, reason = null) {
    this.requireModerator(uid)
    if (!['review', 'comment'].includes(type)) throw pgError('Target type must be review or comment', '22023')
    if (!['hide', 'restore', 'dismiss'].includes(action)) throw pgError('Action must be hide, restore or dismiss', '22023')
    const text = reason === null || reason === undefined ? null : String(reason).trim() || null
    if (text !== null && [...text].length > 500) throw pgError('The reason is too long (500 characters at most)', '22023')

    const stamp = this.now()
    const resolveOpen = (status) => {
      for (const rp of this.reports) {
        if (rp.target_type === type && rp.target_id === id && rp.status === 'open') {
          Object.assign(rp, { status, resolved_by: uid, resolved_at: stamp })
        }
      }
    }
    if (action === 'dismiss') return resolveOpen('dismissed')

    // Hiding or restoring never touches updated_at (touch_updated_at skips it).
    const target = (type === 'review' ? this.reviews : this.review_comments).find((row) => row.id === id)
    // The notification's targets: review_id always, comment_id only for a comment.
    const reviewId = type === 'review' ? id : target?.review_id
    const commentId = type === 'comment' ? id : null
    const isHiddenNotice = (n) => n.type === 'content_hidden' && n.review_id === reviewId && n.comment_id === commentId
    if (action === 'hide') {
      if (!target) throw pgError('target_not_found', 'P0002')
      Object.assign(target, { hidden_at: stamp, hidden_by: uid, hidden_reason: text })
      resolveOpen('hidden')
      // Tell the author (no actor: we don't say which moderator), unless it's
      // their own post or they were already told about this hide.
      if (target.user_id !== uid && !this.notifications.some((n) => n.recipient_id === target.user_id && isHiddenNotice(n))) {
        this.addNotification(target.user_id, null, 'content_hidden', { review_id: reviewId, comment_id: commentId })
      }
      return undefined
    }
    if (!target) throw pgError('target_not_found', 'P0002')
    Object.assign(target, { hidden_at: null, hidden_by: null, hidden_reason: null })
    // Restoring undoes the hide completely, the notification included.
    const kept = this.notifications.filter((n) => !isHiddenNotice(n))
    this.notifications.splice(0, this.notifications.length, ...kept)
    return undefined
  }

  // Port of text_is_allowed in 20261118000000_moderation_checks.sql. Written
  // out again here (not imported from src/lib/moderation.js) so the fake pins
  // the SQL's rules, not the browser's. [[:alnum:]] becomes letters and digits.
  textIsAllowed(text) {
    const value = String(text ?? '')
    const phrase = /(^|[^\p{L}\p{N}])(kill yourself|kys)($|[^\p{L}\p{N}])/iu
    const spam = /(\S)\1{20,}/u
    return !(phrase.test(value) || spam.test(value))
  }

  // The `before insert or update of body` trigger on reviews and review_comments.
  checkTextTrigger(body) {
    if (!this.textIsAllowed(body)) throw pgError('content_flagged', 'P0001')
  }

  // Port of get_review_comments in 20261114000000_review_discussion.sql: the
  // comments of a review you may see, each with the commenter's username
  // (readable even when their own profile isn't).
  getReviewComments(uid, reviewId) {
    const review = this.reviews.find((r) => r.id === reviewId)
    if (!review || !this.canView(uid, review.user_id) || !this.canSeeHidden(uid, review)) return []
    return this.review_comments
      .filter((c) => c.review_id === reviewId)
      .sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1))
      .map((c) => {
        // 20261119000000: a hidden comment is a placeholder (no body, user or
        // username) for everyone except its author and moderators.
        const masked = Boolean(c.hidden_at) && c.user_id !== uid && !this.isModerator(uid)
        const row = { ...clone(c), username: this.profiles.find((p) => p.id === c.user_id)?.username ?? null }
        delete row.hidden_at
        delete row.hidden_by
        const hiddenReason = row.hidden_reason ?? null
        delete row.hidden_reason
        return {
          ...row,
          user_id: masked ? null : row.user_id,
          body: masked ? null : row.body,
          username: masked ? null : row.username,
          is_hidden: Boolean(c.hidden_at),
          hidden_reason: masked ? null : hiddenReason,
          like_count: this.comment_likes.filter((l) => l.comment_id === c.id).length,
          liked_by_me: uid !== null && this.comment_likes.some((l) => l.comment_id === c.id && l.user_id === uid),
        }
      })
  }

  // Port of set_review_like / set_comment_like (20261201000000_community_likes_search).
  setReviewLike(uid, reviewId, liked) {
    if (!uid) throw pgError('not_authenticated', '28000')
    const review = this.reviews.find((r) => r.id === reviewId)
    if (!review || !this.canView(uid, review.user_id) || review.hidden_at) throw pgError('not_found', 'P0002')
    const has = this.review_likes.some((l) => l.review_id === reviewId && l.user_id === uid)
    if (liked && !has) this.review_likes.push({ review_id: reviewId, user_id: uid, created_at: this.now() })
    if (!liked) this.review_likes = this.review_likes.filter((l) => !(l.review_id === reviewId && l.user_id === uid))
    return [{ liked: Boolean(liked), like_count: this.review_likes.filter((l) => l.review_id === reviewId).length }]
  }

  setCommentLike(uid, commentId, liked) {
    if (!uid) throw pgError('not_authenticated', '28000')
    const comment = this.review_comments.find((c) => c.id === commentId)
    const review = comment && this.reviews.find((r) => r.id === comment.review_id)
    if (!comment || comment.hidden_at || !review || review.hidden_at || !this.canView(uid, review.user_id)) throw pgError('not_found', 'P0002')
    const has = this.comment_likes.some((l) => l.comment_id === commentId && l.user_id === uid)
    if (liked && !has) this.comment_likes.push({ comment_id: commentId, user_id: uid, created_at: this.now() })
    if (!liked) this.comment_likes = this.comment_likes.filter((l) => !(l.comment_id === commentId && l.user_id === uid))
    return [{ liked: Boolean(liked), like_count: this.comment_likes.filter((l) => l.comment_id === commentId).length }]
  }

  // Test helper: a comment as if the user had written it.
  addComment(user, review, { body = 'A comment.', parentId = null } = {}) {
    const stamp = this.now()
    const comment = { id: this.id(), review_id: review.id, user_id: user.id, parent_id: parentId, body, created_at: stamp, updated_at: stamp, hidden_at: null, hidden_by: null, hidden_reason: null }
    this.review_comments.push(comment)
    this.onCommentInserted(comment)
    this.syncMentions('review_comments', comment)
    return comment
  }

  // Test helper: a review as if the user had written it (the movie must be
  // ranked, like the real policy requires).
  addReview(user, movieId, { body = 'A review.', isSpoiler = false, createdAt } = {}) {
    const tmdbId = typeof movieId === 'number' ? movieId : this.catalog(movieId).tmdb_id
    const stamp = createdAt ?? this.now()
    const review = { id: this.id(), user_id: user.id, movie_id: tmdbId, body, is_spoiler: isSpoiler, created_at: stamp, updated_at: stamp, hidden_at: null, hidden_by: null, hidden_reason: null }
    this.reviews.push(review)
    this.syncMentions('reviews', review)
    return review
  }

  // ---------------------------------------------------------------- notifications
  // Ports of 20261117000000_notifications.sql.

  // The recipient's row, as the trigger functions insert it.
  addNotification(recipientId, actorId, type, targets = {}) {
    const row = {
      id: this.id(),
      recipient_id: recipientId,
      actor_id: actorId,
      type,
      review_id: targets.review_id ?? null,
      comment_id: targets.comment_id ?? null,
      blend_invite_id: targets.blend_invite_id ?? null,
      movie_id: targets.movie_id ?? null,
      created_at: this.now(),
      seen_at: null,
      read_at: null,
    }
    this.notifications.push(row)
    return row
  }

  // notify_on_comment (after insert on review_comments).
  onCommentInserted(comment) {
    const reviewAuthor = this.reviews.find((r) => r.id === comment.review_id)?.user_id ?? null
    const targets = { review_id: comment.review_id, comment_id: comment.id }
    if (comment.parent_id === null) {
      if (reviewAuthor !== null && reviewAuthor !== comment.user_id) this.addNotification(reviewAuthor, comment.user_id, 'comment', targets)
      return
    }
    const parentAuthor = this.review_comments.find((c) => c.id === comment.parent_id)?.user_id ?? null
    if (parentAuthor !== null && parentAuthor !== comment.user_id) this.addNotification(parentAuthor, comment.user_id, 'reply', targets)
    if (reviewAuthor !== null && reviewAuthor !== comment.user_id && reviewAuthor !== parentAuthor) {
      this.addNotification(reviewAuthor, comment.user_id, 'comment', targets)
    }
  }

  // notify_on_friend_request (after insert on friendships).
  onFriendshipInserted(row) {
    if (row.status === 'pending') this.addNotification(row.addressee_id, row.requester_id, 'friend_request')
  }

  // resolve_friend_request_notifications (after update or delete on friendships).
  onFriendshipChanged(row) {
    const stamp = this.now()
    for (const n of this.notifications) {
      if (n.type === 'friend_request' && n.actor_id === row.requester_id && n.recipient_id === row.addressee_id) {
        n.read_at ??= stamp
        n.seen_at ??= stamp
      }
    }
  }

  // notify_on_blend_invite (after insert on blend_invites).
  onBlendInviteInserted(invite) {
    this.addNotification(invite.invitee_id, invite.inviter_id, 'blend_invite', { blend_invite_id: invite.id })
  }

  // resolve_blend_invite_notifications (after update of status, when no longer pending).
  onBlendInviteStatusChanged(invite) {
    if (invite.status === 'pending') return
    const stamp = this.now()
    for (const n of this.notifications) {
      if (n.type === 'blend_invite' && n.blend_invite_id === invite.id) {
        n.read_at ??= stamp
        n.seen_at ??= stamp
      }
    }
  }

  // ---------------------------------------------------------------- friend tagging
  // Ports of 20261202020000_friend_tagging.sql.

  // mention_handles(): distinct handles, lowercased, in order of first appearance.
  mentionHandles(body) {
    const out = []
    for (const m of String(body ?? '').matchAll(new RegExp(MENTION_PATTERN, 'g'))) {
      const handle = m[1].toLowerCase()
      if (!out.includes(handle)) out.push(handle)
    }
    return out
  }

  // sync_mentions (after insert or update of body on reviews / review_comments).
  syncMentions(table, row) {
    const reviewId = table === 'reviews' ? row.id : row.review_id
    const commentId = table === 'reviews' ? null : row.id
    const tokens = this.mentionHandles(row.body)
    const onPost = (m) => m.review_id === reviewId && m.comment_id === commentId
    // 20261202020100: a removed mention stays (tombstone), so removal is sticky.
    this.mentions = this.mentions.filter((m) => !(onPost(m) && !m.removed_at && !tokens.includes(m.handle.toLowerCase())))
    for (const tok of tokens) {
      if (this.mentions.filter((m) => onPost(m) && !m.removed_at).length >= MAX_MENTIONS) break
      if (this.mentions.some((m) => onPost(m) && m.handle.toLowerCase() === tok)) continue
      const target = this.profiles.find((p) => p.username.toLowerCase() === tok)
      if (!target || target.id === row.user_id || !this.areFriends(row.user_id, target.id)) continue
      if (this.mentions.some((m) => onPost(m) && m.mentioned_id === target.id)) continue // unique index
      const mention = { id: this.id(), author_id: row.user_id, mentioned_id: target.id, review_id: reviewId, comment_id: commentId, handle: target.username, created_at: this.now(), removed_at: null }
      this.mentions.push(mention)
      this.onMentionInserted(mention)
    }
  }

  // notify_on_mention (after insert on mentions), with the unique index
  // notifications_one_mention_idx.
  onMentionInserted(m) {
    if (m.mentioned_id === m.author_id) return
    if (m.comment_id !== null && this.notifications.some((n) => n.recipient_id === m.mentioned_id && n.comment_id === m.comment_id && (n.type === 'comment' || n.type === 'reply'))) return
    if (this.notifications.some((n) => n.type === 'mention' && n.recipient_id === m.mentioned_id && n.review_id === m.review_id && n.comment_id === m.comment_id)) return
    this.addNotification(m.mentioned_id, m.author_id, 'mention', { review_id: m.review_id, comment_id: m.comment_id })
  }

  // get_mentions(p_review_ids, p_comment_ids).
  getMentions(uid, reviewIds = [], commentIds = []) {
    if ((reviewIds ?? []).length > 100 || (commentIds ?? []).length > 100) throw pgError('too_many_ids', '22023')
    return this.mentions
      .filter((m) => !m.removed_at)
      .filter((m) => this.areFriends(m.author_id, m.mentioned_id)) // 20261202020100: unfriended = not linked
      .filter((m) => (m.comment_id === null ? (reviewIds ?? []).includes(m.review_id) : (commentIds ?? []).includes(m.comment_id)))
      .filter((m) => {
        const review = this.reviews.find((r) => r.id === m.review_id)
        if (!review || !this.reviewVisible(uid, review)) return false
        if (m.comment_id === null) return true
        const comment = this.review_comments.find((c) => c.id === m.comment_id)
        return Boolean(comment) && this.canSeeHidden(uid, comment)
      })
      .map((m) => ({ review_id: m.review_id, comment_id: m.comment_id, user_id: m.mentioned_id, username: this.profiles.find((p) => p.id === m.mentioned_id)?.username ?? null, handle: m.handle }))
  }

  watchedWithOf(uid, movieId) {
    return this.watched_with
      .filter((w) => w.user_id === uid && w.movie_id === movieId && !w.removed_at)
      .map((w) => ({ user_id: w.friend_id, username: this.profiles.find((p) => p.id === w.friend_id)?.username ?? null }))
  }

  // get_watched_with(p_movie_id).
  getWatchedWith(uid, movieId) {
    if (!uid) return []
    return this.watchedWithOf(uid, movieId)
  }

  // get_watched_with_for_user(p_user_id) (20261202040000): the live tags
  // p_user_id is part of, either side, one row per (movie, other person),
  // newest first. Only while the reader can see both people.
  getWatchedWithForUser(uid, userId) {
    const live = this.watched_with.filter(
      (w) => (w.user_id === userId || w.friend_id === userId)
        && !w.removed_at
        && this.rankings.some((r) => r.user_id === w.user_id && r.movie_id === w.movie_id)
        && this.areFriends(w.user_id, w.friend_id)
        && this.canView(uid, w.user_id)
        && this.canView(uid, w.friend_id),
    )
    const byPair = new Map()
    for (const w of live) {
      const friendId = w.user_id === userId ? w.friend_id : w.user_id
      const key = `${w.movie_id}:${friendId}`
      const seen = byPair.get(key)
      if (!seen || seen.tagged_at < w.created_at) byPair.set(key, { movie_id: w.movie_id, friend_id: friendId, tagged_at: w.created_at })
    }
    return [...byPair.values()]
      .map((row) => ({ row, movie: this.movies.find((m) => m.tmdb_id === row.movie_id), friend: this.profiles.find((p) => p.id === row.friend_id) }))
      .filter(({ movie, friend }) => movie && friend)
      .sort((a, b) => (a.row.tagged_at !== b.row.tagged_at ? (a.row.tagged_at < b.row.tagged_at ? 1 : -1) : a.movie.title !== b.movie.title ? (a.movie.title < b.movie.title ? -1 : 1) : a.friend.username < b.friend.username ? -1 : 1))
      .map(({ row, movie, friend }) => ({
        movie_id: row.movie_id,
        title: movie.title,
        year: movie.year ?? null,
        poster_path: movie.poster_path ?? null,
        genres: movie.genres ?? [],
        overview: movie.overview ?? '',
        release_date: movie.release_date ?? null,
        friend_id: row.friend_id,
        friend_username: friend.username,
        tagged_at: row.tagged_at,
      }))
  }

  // set_watched_with(p_movie_id, p_user_ids).
  setWatchedWith(uid, movieId, userIds) {
    if (!uid) throw pgError('not_signed_in', '28000')
    const wanted = [...new Set((userIds ?? []).filter(Boolean))]
    if (wanted.length > MAX_MENTIONS) throw pgError('too_many_tags', '22023')
    if (wanted.includes(uid)) throw pgError('cannot_tag_self', '22023')
    if (!this.rankings.some((r) => r.user_id === uid && r.movie_id === movieId)) throw pgError('not_ranked', 'P0002')
    const has = (id) => this.watched_with.some((w) => w.user_id === uid && w.movie_id === movieId && w.friend_id === id)
    if (wanted.some((id) => !has(id) && !this.areFriends(uid, id))) throw pgError('not_friends', '42501')
    this.watched_with = this.watched_with.filter((w) => !(w.user_id === uid && w.movie_id === movieId && !w.removed_at && !wanted.includes(w.friend_id)))
    for (const id of wanted) {
      if (has(id)) continue
      const row = { user_id: uid, movie_id: movieId, friend_id: id, created_at: this.now(), removed_at: null }
      this.watched_with.push(row)
      // notify_on_watched_with + notifications_one_watched_with_idx
      if (!this.notifications.some((n) => n.type === 'watched_with' && n.recipient_id === id && n.actor_id === uid && n.movie_id === movieId)) {
        this.addNotification(id, uid, 'watched_with', { movie_id: movieId })
      }
    }
    return this.watchedWithOf(uid, movieId)
  }

  removeMyMention(uid, reviewId, commentId = null) {
    if (!uid) throw pgError('not_signed_in', '28000')
    const hit = this.mentions.filter((m) => m.mentioned_id === uid && m.review_id === reviewId && m.comment_id === (commentId ?? null) && !m.removed_at)
    for (const m of hit) m.removed_at = this.now()
    return hit.length > 0
  }

  removeMyWatchedWith(uid, userId, movieId) {
    if (!uid) throw pgError('not_signed_in', '28000')
    const hit = this.watched_with.filter((w) => w.friend_id === uid && w.user_id === userId && w.movie_id === movieId && !w.removed_at)
    for (const w of hit) w.removed_at = this.now()
    return hit.length > 0
  }

  // remove_tag / restore_tag (20261202020100): by notification id, recipient only.
  setTagRemoved(uid, notificationId, removed) {
    if (!uid) throw pgError('not_signed_in', '28000')
    const n = this.notifications.find((x) => x.id === notificationId && x.recipient_id === uid)
    if (!n) return false
    let hit = []
    if (n.type === 'mention') {
      hit = this.mentions.filter((m) => m.mentioned_id === uid && m.review_id === n.review_id && m.comment_id === n.comment_id && Boolean(m.removed_at) !== removed)
      if (!removed) {
        hit = hit.filter((m) => {
          const post = m.comment_id === null ? this.reviews.find((r) => r.id === m.review_id) : this.review_comments.find((c) => c.id === m.comment_id)
          return Boolean(post) && this.mentionHandles(post.body).includes(m.handle.toLowerCase())
        })
      }
    } else if (n.type === 'watched_with') {
      hit = this.watched_with.filter((w) => w.friend_id === uid && w.user_id === n.actor_id && w.movie_id === n.movie_id && Boolean(w.removed_at) !== removed)
      if (!removed) hit = hit.filter((w) => this.rankings.some((r) => r.user_id === w.user_id && r.movie_id === w.movie_id))
    }
    const stamp = removed ? this.now() : null
    for (const row of hit) row.removed_at = stamp
    return hit.length > 0
  }

  // The tagger's review of a watched-with movie, when the viewer may see it.
  watchedWithReview(uid, n) {
    return this.reviews.find((r) => r.user_id === n.actor_id && r.movie_id === n.movie_id && !r.hidden_at && this.canView(uid, r.user_id)) ?? null
  }

  // notification_available: the one place that says whether a target can still be opened.
  notificationAvailable(uid, n) {
    if (n.type === 'mention') {
      const m = this.mentions.find((x) => x.mentioned_id === n.recipient_id && x.review_id === n.review_id && x.comment_id === n.comment_id && !x.removed_at)
      const review = m && this.reviews.find((r) => r.id === m.review_id)
      if (!review || !this.canView(uid, review.user_id) || review.hidden_at) return false
      if (!this.areFriends(m.author_id, m.mentioned_id)) return false
      if (m.comment_id === null) return true
      const comment = this.review_comments.find((c) => c.id === m.comment_id)
      return Boolean(comment) && !comment.hidden_at
    }
    if (n.type === 'watched_with') {
      return this.watched_with.some((w) => w.user_id === n.actor_id && w.friend_id === n.recipient_id && w.movie_id === n.movie_id && !w.removed_at)
        && this.rankings.some((r) => r.user_id === n.actor_id && r.movie_id === n.movie_id)
        && this.areFriends(n.actor_id, n.recipient_id)
    }
    if (n.type === 'comment' || n.type === 'reply') {
      const comment = this.review_comments.find((c) => c.id === n.comment_id && c.review_id === n.review_id)
      const review = comment && this.reviews.find((r) => r.id === comment.review_id)
      return Boolean(review) && this.canView(uid, review.user_id) && !comment.hidden_at && !review.hidden_at
    }
    if (n.type === 'content_hidden') {
      // Available while the post exists, hidden or not: its author can always see it.
      if (n.comment_id !== null) return this.review_comments.some((c) => c.id === n.comment_id && c.review_id === n.review_id)
      return this.reviews.some((r) => r.id === n.review_id)
    }
    if (n.type === 'friend_request') {
      return this.friendships.some((f) => f.requester_id === n.actor_id && f.addressee_id === n.recipient_id && f.status === 'pending')
    }
    if (n.type === 'blend_invite') {
      const invite = this.blend_invites.find((i) => i.id === n.blend_invite_id)
      return Boolean(invite) && invite.status === 'pending' && new Date(invite.expires_at).getTime() > this.nowMs()
    }
    return false
  }

  getNotifications(uid, limit = 30) {
    if (!uid) throw pgError('Not signed in', '28000')
    const take = Math.max(1, Math.min(limit ?? 30, 100))
    return this.notifications
      .filter((n) => n.recipient_id === uid)
      // 20261202020000: mentions / watched-with tags that aren't available are left out.
      .filter((n) => (n.type !== 'mention' && n.type !== 'watched_with') || this.notificationAvailable(uid, n))
      .sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1))
      .slice(0, take)
      .map((n) => {
        const review = this.reviews.find((r) => r.id === n.review_id)
        const comment = this.review_comments.find((c) => c.id === n.comment_id)
        const visible = Boolean(review) && this.canView(uid, review.user_id) && this.canSeeHidden(uid, review)
        const available = this.notificationAvailable(uid, n)
        if (n.type === 'watched_with') {
          const theirs = available ? this.watchedWithReview(uid, n) : null
          return {
            id: n.id,
            type: n.type,
            created_at: n.created_at,
            seen_at: n.seen_at,
            read_at: n.read_at,
            actor_username: this.profiles.find((p) => p.id === n.actor_id)?.username ?? null,
            review_id: theirs?.id ?? null,
            comment_id: null,
            review_author_username: available ? this.profiles.find((p) => p.id === n.actor_id)?.username ?? null : null,
            movie_title: available ? this.movies.find((m) => m.tmdb_id === n.movie_id)?.title ?? null : null,
            preview: null,
            available,
            movie_id: available ? n.movie_id : null, // 20261202040000
          }
        }
        const mentionPreview = n.type === 'mention' && available
          ? n.comment_id ? [...comment.body].slice(0, 120).join('') : review.is_spoiler ? null : [...review.body].slice(0, 120).join('')
          : undefined
        return {
          id: n.id,
          type: n.type,
          created_at: n.created_at,
          seen_at: n.seen_at,
          read_at: n.read_at,
          actor_username: this.profiles.find((p) => p.id === n.actor_id)?.username ?? null,
          review_id: n.review_id,
          comment_id: n.comment_id,
          review_author_username: visible ? this.profiles.find((p) => p.id === review.user_id)?.username ?? null : null,
          movie_title: visible ? this.movies.find((m) => m.tmdb_id === review.movie_id)?.title ?? null : null,
          // content_hidden shows the moderator's reason; everything else the comment text.
          preview: mentionPreview !== undefined ? mentionPreview : !available
            ? null
            : n.type === 'content_hidden'
              ? (comment ?? review)?.hidden_reason ?? null
              : comment ? [...comment.body].slice(0, 120).join('') : null,
          available,
          movie_id: null,
        }
      })
  }

  openNotification(uid, id) {
    if (!uid) throw pgError('Not signed in', '28000')
    const n = this.notifications.find((row) => row.id === id && row.recipient_id === uid)
    if (!n) return []
    const stamp = this.now()
    n.read_at ??= stamp
    n.seen_at ??= stamp
    if (n.type === 'watched_with') {
      const available = this.notificationAvailable(uid, n)
      return [{
        available,
        type: n.type,
        review_id: available ? this.watchedWithReview(uid, n)?.id ?? null : null,
        comment_id: null,
        review_author_username: available ? this.profiles.find((p) => p.id === n.actor_id)?.username ?? null : null,
        movie_id: available ? n.movie_id : null, // 20261202040000
      }]
    }
    const review = this.reviews.find((r) => r.id === n.review_id)
    const visible = Boolean(review) && this.canView(uid, review.user_id) && this.canSeeHidden(uid, review)
    return [{
      available: this.notificationAvailable(uid, n),
      type: n.type,
      review_id: n.review_id,
      comment_id: n.comment_id,
      review_author_username: visible ? this.profiles.find((p) => p.id === review.user_id)?.username ?? null : null,
      movie_id: null,
    }]
  }

  // ---------------------------------------------------------------- blends
  // Ports of get_my_blends and get_blend_members (20261104000000_movie_blends.sql).

  isBlendMember(uid, blendId) {
    return uid !== null && this.blend_members.some((m) => m.blend_id === blendId && m.user_id === uid)
  }

  getMyBlends(uid) {
    const username = (id) => this.profiles.find((p) => p.id === id)?.username ?? null
    return this.blends
      .filter((blend) => this.isBlendMember(uid, blend.id))
      .map((blend) => {
        const members = this.blend_members.filter((m) => m.blend_id === blend.id)
        return {
          blend_id: blend.id,
          name: blend.name ?? null,
          owner_id: blend.owner_id,
          owner_username: username(blend.owner_id),
          member_ids: members.map((m) => m.user_id),
          member_usernames: members.map((m) => username(m.user_id)),
          member_count: members.length,
          joined_at: members.find((m) => m.user_id === uid).joined_at,
        }
      })
  }

  // Pending, unexpired invites for uid (get_my_blend_invites).
  getMyBlendInvites(uid) {
    const username = (id) => this.profiles.find((p) => p.id === id)?.username ?? null
    return this.blend_invites
      .filter((i) => i.invitee_id === uid && i.status === 'pending' && new Date(i.expires_at) > new Date())
      .map((i) => ({
        invite_id: i.id,
        blend_id: i.blend_id,
        inviter_username: username(i.inviter_id),
        member_count: this.blend_members.filter((m) => m.blend_id === i.blend_id).length,
        expires_at: i.expires_at,
      }))
  }

  // get_blend_sent_invites: the owner's invites for one blend (any status but
  // accepted; a pending one past its date reads 'expired'; current members left out).
  getBlendSentInvites(uid, blendId) {
    if (this.blends.find((b) => b.id === blendId)?.owner_id !== uid) return []
    const now = new Date() // same clock as getMyBlendInvites and the invites' expires_at
    return this.blend_invites
      .filter((i) => i.blend_id === blendId && i.status !== 'accepted')
      .filter((i) => !this.blend_members.some((m) => m.blend_id === blendId && m.user_id === i.invitee_id))
      .map((i) => ({
        invite_id: i.id,
        invitee_id: i.invitee_id,
        invitee_username: this.profiles.find((p) => p.id === i.invitee_id)?.username ?? null,
        status: i.status === 'pending' && new Date(i.expires_at) <= now ? 'expired' : i.status,
        created_at: i.created_at,
        expires_at: i.expires_at,
      }))
  }

  // Ports of 20261202010000_blend_management.sql: owner-only management.
  lockOwnedBlend(uid, blendId) {
    if (!uid) throw pgError('Not signed in', '28000')
    const blend = this.blends.find((b) => b.id === blendId)
    if (!blend || !this.isBlendMember(uid, blendId)) throw pgError('blend_not_found', 'P0002')
    if (blend.owner_id !== uid) throw pgError('not_blend_owner', '42501')
    return blend
  }

  renameBlend(uid, blendId, name) {
    const blend = this.lockOwnedBlend(uid, blendId)
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim() || null
    // char_length counts code points; blend_name_visible strips invisible characters.
    const invisible = /[\s\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]|\u034F|\p{Variation_Selector}/gu
    if (clean && ([...clean].length > 40 || clean.replace(invisible, '') === '')) throw pgError('name_invalid', '22023')
    blend.name = clean
    return clean
  }

  removeBlendMember(uid, blendId, userId) {
    this.lockOwnedBlend(uid, blendId)
    if (!userId || userId === uid) throw pgError('cannot_remove_owner', '22023')
    const before = this.blend_members.length
    this.blend_members = this.blend_members.filter((m) => !(m.blend_id === blendId && m.user_id === userId))
    if (this.blend_members.length === before) throw pgError('not_member', 'P0002')
    for (const i of this.blend_invites) {
      if (i.blend_id === blendId && i.inviter_id === userId && i.status === 'pending') this.setBlendInviteStatus(i, 'cancelled')
    }
    return null
  }

  cancelBlendInvite(uid, inviteId) {
    if (!uid) throw pgError('Not signed in', '28000')
    const invite = this.blend_invites.find((i) => i.id === inviteId)
    if (!invite) throw pgError('invite_invalid', 'P0001')
    this.lockOwnedBlend(uid, invite.blend_id)
    if (invite.status !== 'pending') throw pgError('invite_invalid', 'P0001')
    this.setBlendInviteStatus(invite, 'cancelled')
    return null
  }

  // invite_to_blend: owner invites a friend to a blend with room.
  inviteToBlend(uid, blendId, inviteeId) {
    const blend = this.blends.find((b) => b.id === blendId)
    if (!blend) throw pgError('blend_not_found', 'P0001')
    if (blend.owner_id !== uid) throw pgError('not_blend_owner', 'P0001')
    if (this.blend_members.filter((m) => m.blend_id === blendId).length >= 5) throw pgError('blend_full', 'P0001')
    // An old invite past its date no longer counts as open (same as the SQL).
    for (const i of this.blend_invites) {
      if (i.blend_id === blendId && i.invitee_id === inviteeId && i.status === 'pending' && new Date(i.expires_at) <= new Date()) i.status = 'expired'
    }
    if (this.blend_invites.some((i) => i.blend_id === blendId && i.invitee_id === inviteeId && i.status === 'pending')) {
      throw pgError('already_invited', 'P0001')
    }
    const friends = this.getFriendships(uid).filter((f) => f.direction === 'friends').map((f) => f.user_id)
    if (!friends.includes(inviteeId)) throw pgError('not_friends', 'P0001')
    return this.addBlendInvite(blendId, this.profiles.find((p) => p.id === uid), { id: inviteeId }).id
  }

  // leave_blend: a member leaves; the owner leaving disbands the blend.
  leaveBlend(uid, blendId) {
    const blend = this.blends.find((b) => b.id === blendId)
    if (!blend || !this.isBlendMember(uid, blendId)) throw pgError('blend_not_found', 'P0001')
    if (blend.owner_id === uid) {
      this.blends = this.blends.filter((b) => b.id !== blendId)
      this.blend_members = this.blend_members.filter((m) => m.blend_id !== blendId)
    } else {
      this.blend_members = this.blend_members.filter((m) => !(m.blend_id === blendId && m.user_id === uid))
    }
    return null
  }

  // create_blend: needs friends, 15 rankings, friend-only invitees. Returns the blend id.
  createBlend(uid, friendIds) {
    if (!friendIds?.length) throw pgError('friend_required', 'P0001')
    if (this.rankings.filter((r) => r.user_id === uid).length < 15) throw pgError('not_enough_rankings', 'P0001')
    const friends = new Set(this.getFriendships(uid).filter((f) => f.direction === 'friends').map((f) => f.user_id))
    if (!friendIds.every((id) => friends.has(id))) throw pgError('not_friends', 'P0001')
    const owner = this.profiles.find((p) => p.id === uid)
    const id = this.addBlend(owner)
    for (const friendId of friendIds) this.addBlendInvite(id, owner, { id: friendId })
    return id
  }

  // respond_to_blend_invite: accepting joins the blend. Returns the blend id.
  respondToBlendInvite(uid, inviteId, accept) {
    // Lost the race for the last seat: the winner's join expired this invite.
    const lost = this.blend_invites.find((i) => i.id === inviteId && i.invitee_id === uid && i.status === 'expired')
    if (lost && this.blend_members.filter((m) => m.blend_id === lost.blend_id).length >= 5) throw pgError('blend_full', 'P0001')
    const invite = this.blend_invites.find((i) => i.id === inviteId && i.invitee_id === uid && i.status === 'pending')
    if (!invite) throw pgError('invite_invalid', 'P0001')
    if (new Date(invite.expires_at) <= new Date()) throw pgError('invite_expired', 'P0001')
    if (accept) {
      if (this.blend_members.filter((m) => m.blend_id === invite.blend_id).length >= 5) throw pgError('blend_full', 'P0001')
      this.blend_members.push({ blend_id: invite.blend_id, user_id: uid, joined_at: this.now() })
    }
    this.setBlendInviteStatus(invite, accept ? 'accepted' : 'declined')
    // expire_invites_when_blend_full: a full blend's other open invites expire.
    if (accept && this.blend_members.filter((m) => m.blend_id === invite.blend_id).length >= 5) {
      for (const other of this.blend_invites) {
        if (other.blend_id === invite.blend_id && other.status === 'pending') this.setBlendInviteStatus(other, 'expired')
      }
    }
    return invite.blend_id
  }

  getBlendMembers(uid, blendId) {
    if (!this.isBlendMember(uid, blendId)) return []
    const owner = this.blends.find((b) => b.id === blendId)?.owner_id
    return this.blend_members
      .filter((m) => m.blend_id === blendId)
      .map((m) => ({
        user_id: m.user_id,
        username: this.profiles.find((p) => p.id === m.user_id)?.username ?? null,
        is_owner: m.user_id === owner,
        joined_at: m.joined_at,
      }))
  }

  getFriendships(uid) {
    if (!uid) return []
    return this.friendships
      .filter((f) => f.requester_id === uid || f.addressee_id === uid)
      .map((f) => {
        const otherId = f.requester_id === uid ? f.addressee_id : f.requester_id
        const profile = this.profiles.find((p) => p.id === otherId)
        return profile && {
          user_id: profile.id,
          username: profile.username,
          direction: f.status === 'accepted' ? 'friends' : f.addressee_id === uid ? 'incoming' : 'outgoing',
          created_at: f.created_at,
        }
      })
      .filter(Boolean)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  }

  sendFriendRequest(uid, other) {
    if (!uid) throw pgError('Not signed in', '28000')
    if (!other || other === uid) throw pgError("You can't add yourself", '22023')
    if (!this.profiles.some((p) => p.id === other)) throw pgError('User not found', 'P0002')
    const existing = this.friendships.find(
      (f) => (f.requester_id === uid && f.addressee_id === other) || (f.requester_id === other && f.addressee_id === uid),
    )
    if (!existing) {
      const row = { requester_id: uid, addressee_id: other, status: 'pending', created_at: this.now() }
      this.friendships.push(row)
      this.onFriendshipInserted(row)
      return 'sent'
    }
    if (existing.status === 'accepted') return 'already_friends'
    if (existing.requester_id === uid) return 'already_sent'
    existing.status = 'accepted'
    this.onFriendshipChanged(existing) // an update, not an insert: nobody is notified
    return 'accepted'
  }

  searchUsers(uid, q) {
    const text = String(q ?? '').trim()
    if (!uid || text.length < 2) return []
    return this.profiles
      .filter((p) => p.username.toLowerCase().startsWith(text.toLowerCase()))
      .sort((a, b) => a.username.localeCompare(b.username))
      .slice(0, 20)
      .map((p) => ({ id: p.id, username: p.username }))
  }

  // Port of user_movie_scores (20261112000000_blend_revisions.sql): every
  // ranking's score for its user, unrounded. userIds limits it to some users.
  userMovieScores(userIds = null) {
    const out = []
    const byUser = new Map()
    for (const r of this.rankings) {
      if (userIds && !userIds.includes(r.user_id)) continue
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, [])
      byUser.get(r.user_id).push(r)
    }
    for (const rows of byUser.values()) {
      for (const r of rows) {
        const catTotal = rows.filter((x) => x.category === r.category).length
        const tierSize = rows.filter((x) => x.position === r.position).length
        const throughTier = rows.filter((x) => x.category === r.category && x.position <= r.position).length
        const fromTop = catTotal - 1 > 0 ? 1 - ((throughTier - tierSize) + (tierSize - 1) / 2) / (catTotal - 1) : 0.5
        const [min, max] = { loved: [6.0, 10.0], okay: [4.0, 5.9], meh: [0.0, 3.9] }[r.category]
        out.push({ user_id: r.user_id, movie_id: r.movie_id, created_at: r.created_at, score: min + (max - min) * fromTop })
      }
    }
    return out
  }

  // Port of get_review_feed (20261115000000_review_feed.sql): a page of
  // reviews you may see, with the author, the movie, the comment count and
  // the author's score (only once they've ranked 10 movies, SCORE_UNLOCK).
  getReviewFeed(uid, { scope = 'everyone', sort = 'recent', limit = 20, offset = 0, query = null } = {}) {
    if (!['everyone', 'friends'].includes(scope)) throw pgError('Scope must be everyone or friends', '22023')
    if (!['recent', 'discussed'].includes(sort)) throw pgError('Sort must be recent or discussed', '22023')
    const cap = Math.min(Math.max(limit ?? 20, 1), 200)
    const skip = Math.max(offset ?? 0, 0)
    const comments = (reviewId) => this.review_comments.filter((c) => c.review_id === reviewId && !c.hidden_at).length

    // 20261201000000: optional search over the movie title or username, never the text.
    const needle = query?.trim() ? query.trim().slice(0, 100).toLowerCase() : null
    const matches = (r) => !needle
      || (this.movies.find((m) => m.tmdb_id === r.movie_id)?.title ?? '').toLowerCase().includes(needle)
      || (this.profiles.find((p) => p.id === r.user_id)?.username ?? '').toLowerCase().includes(needle)
    const visible = this.reviews.filter(
      (r) => this.canView(uid, r.user_id) && !r.hidden_at && (scope === 'everyone' || (uid !== null && r.user_id !== uid && this.areFriends(uid, r.user_id))) && matches(r),
    )
    visible.sort(
      (a, b) =>
        (sort === 'discussed' ? comments(b.id) - comments(a.id) : 0)
        || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)
        || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    )
    const page = visible.slice(skip, skip + cap)
    const scores = this.userMovieScores([...new Set(page.map((r) => r.user_id))])

    return page.flatMap((r) => {
      const movie = this.movies.find((m) => m.tmdb_id === r.movie_id)
      if (!movie) return []
      const rankedCount = this.rankings.filter((x) => x.user_id === r.user_id).length
      const own = scores.find((s) => s.user_id === r.user_id && s.movie_id === r.movie_id)
      return [{
        id: r.id,
        user_id: r.user_id,
        username: this.profiles.find((p) => p.id === r.user_id)?.username ?? null,
        movie_id: r.movie_id,
        title: movie.title,
        year: movie.year,
        poster_path: movie.poster_path,
        genres: movie.genres ?? [],
        overview: movie.overview ?? '',
        body: r.body,
        is_spoiler: r.is_spoiler,
        created_at: r.created_at,
        updated_at: r.updated_at,
        comment_count: comments(r.id),
        score: rankedCount >= 10 && own ? Math.round(own.score * 10) / 10 : null,
        like_count: this.review_likes.filter((l) => l.review_id === r.id).length,
        liked_by_me: uid !== null && this.review_likes.some((l) => l.review_id === r.id && l.user_id === uid),
      }]
    })
  }

  // Port of get_leaderboard (latest version, in the ranking_categories migration).
  // 20261201000000: period 'all' (no window), an optional genre (ranked within
  // it) and each movie's genres.
  // 20261202030000: unknown periods and categories are an error (22023), not
  // an empty board; All Time has no lower bound.
  getLeaderboard(period = 'weekly', category = 'highest', limit = 10, genre = null) {
    const days = { weekly: 7, monthly: 30, all: Infinity }[period]
    if (!days) throw pgError(`get_leaderboard: unknown period ${period === null ? 'NULL' : `'${period}'`}`, '22023')
    if (!['highest', 'watched'].includes(category)) throw pgError(`get_leaderboard: unknown category ${category === null ? 'NULL' : `'${category}'`}`, '22023')
    const cutoff = days === Infinity ? -Infinity : Date.now() - days * 86400000

    const scored = this.userMovieScores()
      .filter((s) => new Date(s.created_at).getTime() >= cutoff)
      .map((s) => ({ movie_id: s.movie_id, score: s.score }))

    const byMovie = new Map()
    for (const s of scored) {
      if (!byMovie.has(s.movie_id)) byMovie.set(s.movie_id, [])
      byMovie.get(s.movie_id).push(s.score)
    }
    const rows = []
    for (const [movieId, scores] of byMovie) {
      const movie = this.movies.find((m) => m.tmdb_id === movieId)
      if (!movie) continue
      if (genre?.trim() && !(movie.genres ?? []).includes(genre.trim())) continue
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length
      rows.push({ movie_id: movieId, title: movie.title, year: movie.year, poster_path: movie.poster_path, score: Math.round(avg * 10) / 10, rankers: scores.length, genres: movie.genres ?? [] })
    }
    rows.sort((a, b) =>
      (category === 'watched' ? b.rankers - a.rankers : 0) || b.score - a.score || b.rankers - a.rankers || a.title.localeCompare(b.title),
    )
    const cap = Math.min(Math.max(limit ?? 10, 1), 100)
    return rows.slice(0, cap).map((row, i) => ({ ...row, rank: i + 1 }))
  }

  // Today's date in UTC ('YYYY-MM-DD'), the "is it out yet" line used by
  // 20261202031000_upcoming_bookmarks.
  todayUtc() {
    return new Date(Date.now()).toISOString().slice(0, 10)
  }

  // Port of get_popular_upcoming (20261202031000_upcoming_bookmarks): movies
  // not out yet, by distinct users with them on their watchlist; ties go to
  // the earliest release date, then the lowest TMDb id. At most 50.
  getPopularUpcoming(limit = 50) {
    const today = this.todayUtc()
    const savers = new Map()
    for (const w of this.watchlist) {
      const movie = this.movies.find((m) => m.tmdb_id === w.movie_id)
      if (!movie?.release_date || !(movie.release_date > today)) continue
      if (!savers.has(movie.tmdb_id)) savers.set(movie.tmdb_id, new Set())
      savers.get(movie.tmdb_id).add(w.user_id)
    }
    const rows = [...savers].map(([id, users]) => {
      const m = this.movies.find((x) => x.tmdb_id === id)
      return { movie_id: id, title: m.title, year: m.year ?? null, poster_path: m.poster_path ?? null, genres: m.genres ?? [], release_date: m.release_date, bookmarks: users.size }
    })
    rows.sort((a, b) => b.bookmarks - a.bookmarks || a.release_date.localeCompare(b.release_date) || a.movie_id - b.movie_id)
    const cap = Math.min(Math.max(limit ?? 50, 1), 50)
    return rows.slice(0, cap).map((row, i) => ({ ...row, rank: i + 1 }))
  }

  // ---------------------------------------------------------------- clients

  // What `createClient` from @supabase/supabase-js returns in tests.
  //   service key                          -> admin client (skips RLS)
  //   publishable key, persistSession:false -> a server-side client (api/login.js)
  //   publishable key otherwise            -> the browser client (supabase.js)
  createClient(url, key, options = {}) {
    if (key === SERVICE_KEY) return new FakeClient(this, { role: 'service' })
    if (options?.auth?.persistSession === false) return new FakeClient(this, { role: 'user' })
    const client = new FakeClient(this, { role: 'user', browser: true })
    this.browser = client
    return client
  }

  // ---------------------------------------------------------------- network

  // Logs `fetch:<key>` when a request starts and `fetched:<key>` when it has
  // an answer (or failed to connect), so a test can wait for a request to be
  // over instead of sleeping and hoping.
  async fetch(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href ?? String(input), 'http://localhost')
    const key = `${(init.method ?? 'GET').toUpperCase()} ${url.pathname}`
    let status = null
    try {
      const response = await this.answer(url, init)
      status = response.status
      return response
    } finally {
      this.log(`fetched:${key}`, { status })
    }
  }

  async answer(url, init) {
    const method = (init.method ?? 'GET').toUpperCase()
    const key = `${method} ${url.pathname}`
    this.log(`fetch:${key}`, { url: url.href, init })
    await this.whileOpen()

    const injected = this.takeFailure(key)
    if (injected) {
      if (injected.network) throw new TypeError('Failed to fetch')
      return jsonResponse(injected.status ?? 500, injected.body ?? { error: 'Boom' })
    }
    await this.gate(key)

    if (url.hostname === 'api.themoviedb.org') return this.tmdbRequest(url, init)
    if (url.hostname === 'www.omdbapi.com') return this.omdbRequest(url)
    if (url.pathname.startsWith('/api/')) return this.callHandler(url, method, init)
    return jsonResponse(404, { error: 'Not found' })
  }

  // Runs the real handler in api/ the way scripts/vite-api-plugin.js does.
  async callHandler(url, method, init) {
    const route = resolveRoute(url.pathname)
    if (!route) return jsonResponse(404, { error: 'Not found' })

    let body
    if (['POST', 'PUT', 'PATCH'].includes(method) && init.body) {
      try { body = JSON.parse(init.body) } catch { body = init.body }
    }
    const headers = {}
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v
    const req = { method, query: { ...Object.fromEntries(url.searchParams), ...route.params }, body, headers }
    const res = {
      statusCode: 200,
      headers: {},
      status(code) { this.statusCode = code; return this },
      json(payload) { this.payload = payload; return this },
      setHeader(name, value) { this.headers[String(name).toLowerCase()] = value },
    }
    try {
      const { default: handler } = await import(/* @vite-ignore */ route.file)
      await handler(req, res)
    } catch (error) {
      return jsonResponse(500, { error: `Internal error: ${error.message}` })
    }
    return jsonResponse(res.statusCode, res.payload ?? {}, res.headers)
  }

  // OMDb: https://www.omdbapi.com/?i=tt1234567&apikey=KEY
  omdbRequest(url) {
    const o = this.omdb
    const imdbId = url.searchParams.get('i')
    this.log(`omdb:${imdbId}`, { url: url.href })
    if (o.down) return jsonResponse(503, {})
    if (url.searchParams.get('apikey') !== OMDB_KEY) return jsonResponse(401, { Response: 'False', Error: 'Invalid API key!' })
    // Like the real service, a used-up daily limit is an HTTP 401.
    if (o.limitReached) return jsonResponse(401, { Response: 'False', Error: 'Request limit reached!' })
    const entry = o.ratings.get(imdbId)
    return entry ? jsonResponse(200, entry) : jsonResponse(200, { Response: 'False', Error: 'Incorrect IMDb ID.' })
  }

  // The parts of TMDb the app uses (api/_lib/tmdb.js talks to https://api.themoviedb.org/3).
  tmdbRequest(url, init) {
    const t = this.tmdb
    this.log(`tmdb:${url.pathname}`, { url: url.href })
    const auth = init.headers?.Authorization ?? init.headers?.authorization
    if (auth !== `Bearer ${TMDB_TOKEN}`) return jsonResponse(401, { status_message: 'Invalid API key' })
    if (t.down) return jsonResponse(503, { status_message: 'Service unavailable' })
    const path = url.pathname.replace(/^\/3/, '')

    if (path === '/search/movie') {
      const q = (url.searchParams.get('query') ?? '').toLowerCase()
      return jsonResponse(200, { results: t.movies.filter((m) => m.title.toLowerCase().includes(q)) })
    }
    if (path === '/search/person') {
      const q = (url.searchParams.get('query') ?? '').toLowerCase()
      return jsonResponse(200, { results: t.people.filter((p) => p.name.toLowerCase().includes(q)).map(({ credits: _credits, ...person }) => person) })
    }
    const personCredits = /^\/person\/(\d+)\/movie_credits$/.exec(path)
    if (personCredits) {
      const person = t.people.find((p) => p.id === Number(personCredits[1]))
      if (!person) return jsonResponse(404, { status_message: 'The resource you requested could not be found.' })
      return jsonResponse(200, { id: person.id, cast: person.credits })
    }
    if (path === '/trending/movie/week') return jsonResponse(200, { results: t.trending })
    // 20 per page, like TMDb. The list is whatever was added with
    // upcoming: true, released or not (the real list carries recent releases).
    if (path === '/movie/upcoming') {
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
      return jsonResponse(200, { page, results: t.upcoming.slice((page - 1) * 20, page * 20), total_pages: Math.ceil(t.upcoming.length / 20) })
    }

    const recs = /^\/movie\/(\d+)\/recommendations$/.exec(path)
    if (recs) {
      const id = Number(recs[1])
      if (t.failing.has(id)) return jsonResponse(500, { status_message: 'Boom' })
      return jsonResponse(200, { results: t.recommendations.get(id) ?? [] })
    }

    const external = /^\/movie\/(\d+)\/external_ids$/.exec(path)
    if (external) {
      const id = Number(external[1])
      if (t.failing.has(id)) return jsonResponse(500, { status_message: 'Boom' })
      const known = t.movies.find((m) => m.id === id)
      const catalog = MOVIES.find((m) => m.tmdb_id === id)
      if (known) return jsonResponse(200, { id, imdb_id: known.imdb_id ?? catalog?.imdb_id ?? null })
      if (catalog) return jsonResponse(200, { id, imdb_id: catalog.imdb_id ?? null })
      return jsonResponse(404, { status_message: 'The resource you requested could not be found.' })
    }

    const providers = /^\/movie\/(\d+)\/watch\/providers$/.exec(path)
    if (providers) {
      const id = Number(providers[1])
      if (t.failing.has(id)) return jsonResponse(500, { status_message: 'Boom' })
      // Like TMDb, an id it doesn't know is a 404.
      const known = t.providers.has(id) || t.movies.some((m) => m.id === id) || MOVIES.some((m) => m.tmdb_id === id)
      if (!known) return jsonResponse(404, { status_message: 'The resource you requested could not be found.' })
      return jsonResponse(200, { id, results: t.providers.has(id) ? { US: t.providers.get(id) } : {} })
    }

    const videos = /^\/movie\/(\d+)\/videos$/.exec(path)
    if (videos) {
      const id = Number(videos[1])
      if (t.failing.has(id)) return jsonResponse(500, { status_message: 'Boom' })
      const known = t.movies.some((m) => m.id === id) || MOVIES.some((m) => m.tmdb_id === id) || t.videos.has(id)
      if (!known) return jsonResponse(404, { status_message: 'The resource you requested could not be found.' })
      return jsonResponse(200, { id, results: t.videos.get(id) ?? [] })
    }

    const details = /^\/movie\/(\d+)$/.exec(path)
    if (details) {
      const id = Number(details[1])
      if (t.failing.has(id)) return jsonResponse(500, { status_message: 'Boom' })
      const known = t.movies.find((m) => m.id === id)
      if (known) return jsonResponse(200, known)
      const catalog = MOVIES.find((m) => m.tmdb_id === id)
      if (catalog) return jsonResponse(200, this.rawFromCatalog(catalog.id, { genres: (catalog.genres ?? []).map((name) => ({ name })) }))
      return jsonResponse(404, { status_message: 'The resource you requested could not be found.' })
    }
    return jsonResponse(404, { status_message: 'Not found' })
  }
}

// ------------------------------------------------------------------ client

class FakeClient {
  constructor(backend, { role, browser = false }) {
    this.backend = backend
    this.role = role // 'user' | 'service'
    this.session = null
    this.listeners = new Set()

    if (browser && backend.initialUserId) {
      const user = backend.users.find((u) => u.id === backend.initialUserId)
      if (user) this.session = backend.makeSession(user)
    }

    this.auth = this.buildAuth()
    this.storage = this.buildStorage()
    this.rpc = this.rpc.bind(this)
  }

  // Who the database sees: a valid access token, no session, or an expired token.
  context() {
    if (this.role === 'service') return { uid: null, service: true, expired: false }
    if (!this.session) return { uid: null, service: false, expired: false }
    const valid = this.backend.validTokens.has(this.session.access_token)
    return { uid: valid ? this.session.user.id : null, service: false, expired: !valid }
  }

  notify(event) {
    // Supabase calls listeners asynchronously, like this.
    for (const listener of [...this.listeners]) Promise.resolve().then(() => listener(event, this.session))
  }

  setSession(session, event) {
    this.session = session
    this.notify(event)
  }

  from(table) {
    return new Query(this, table)
  }

  async rpc(name, args = {}) {
    const b = this.backend
    const key = `rpc:${name}`
    b.log(key, args)
    await Promise.resolve()
    await b.whileOpen()
    const injected = b.takeFailure(key)
    if (injected) return { data: null, error: typeof injected === 'string' ? { message: injected } : injected }
    await b.gate(key)

    const ctx = this.context()
    if (ctx.expired) return { data: null, error: pgError('JWT expired', 'PGRST303') }
    const uid = ctx.uid
    try {
      switch (name) {
        case 'save_ranking':
          b.saveRanking(uid, args.p_movie_id, args.p_category, args.p_position, args.p_tied ?? false)
          return { data: null, error: null }
        case 'remove_ranking':
          b.removeRanking(uid, args.p_movie_id)
          return { data: null, error: null }
        case 'get_friendships':
          return { data: b.getFriendships(uid), error: null }
        case 'send_friend_request':
          return { data: b.sendFriendRequest(uid, args.p_user_id), error: null }
        case 'search_users':
          return { data: b.searchUsers(uid, args.q), error: null }
        // Movie Blend: seeded blends and their members (addBlend). The invite lists stay empty; addBlendInvite only drives notifications.
        case 'get_my_blends':
          return { data: b.getMyBlends(uid), error: null }
        case 'get_blend_members':
          return { data: b.getBlendMembers(uid, args.p_blend_id), error: null }
        case 'get_my_blend_invites':
          return { data: b.getMyBlendInvites(uid), error: null }
        case 'get_blend_sent_invites':
          return { data: b.getBlendSentInvites(uid, args.p_blend_id), error: null }
        case 'invite_to_blend':
          return { data: b.inviteToBlend(uid, args.p_blend_id, args.p_user_id), error: null }
        case 'leave_blend':
          return { data: b.leaveBlend(uid, args.p_blend_id), error: null }
        case 'create_blend':
          return { data: b.createBlend(uid, args.p_friend_ids), error: null }
        case 'respond_to_blend_invite':
          return { data: b.respondToBlendInvite(uid, args.p_invite_id, args.p_accept), error: null }
        case 'rename_blend':
          return { data: b.renameBlend(uid, args.p_blend_id, args.p_name), error: null }
        case 'remove_blend_member':
          return { data: b.removeBlendMember(uid, args.p_blend_id, args.p_user_id), error: null }
        case 'cancel_blend_invite':
          return { data: b.cancelBlendInvite(uid, args.p_invite_id), error: null }
        case 'get_notifications':
          return { data: b.getNotifications(uid, args.p_limit ?? 30), error: null }
        case 'open_notification':
          return { data: b.openNotification(uid, args.p_id), error: null }
        case 'get_review_feed':
          return { data: b.getReviewFeed(uid, { scope: args.p_scope, sort: args.p_sort, limit: args.p_limit, offset: args.p_offset, query: args.p_query ?? null }), error: null }
        case 'get_review_like_summary': {
          const review = b.reviews.find((row) => row.id === args.p_review_id)
          if (!review || review.hidden_at || !b.reviewVisible(uid, review)) return { data: [], error: null }
          const likes = b.review_likes.filter((row) => row.review_id === review.id)
          return { data: [{ liked: likes.some((row) => row.user_id === uid), like_count: likes.length }], error: null }
        }
        case 'set_review_like':
          return { data: b.setReviewLike(uid, args.p_review_id, args.p_liked), error: null }
        case 'set_comment_like':
          return { data: b.setCommentLike(uid, args.p_comment_id, args.p_liked), error: null }
        case 'get_reports':
          return { data: b.getReports(uid, { status: args.p_status, limit: args.p_limit, offset: args.p_offset }), error: null }
        case 'moderate_content':
          b.moderateContent(uid, args.p_target_type, args.p_target_id, args.p_action, args.p_reason ?? null)
          return { data: null, error: null }
        case 'get_review_comments':
          return { data: b.getReviewComments(uid, args.p_review_id), error: null }
        case 'get_mentions':
          return { data: b.getMentions(uid, args.p_review_ids ?? [], args.p_comment_ids ?? []), error: null }
        case 'get_watched_with':
          if (!uid) return { data: null, error: pgError('permission denied for function get_watched_with', '42501') }
          return { data: b.getWatchedWith(uid, args.p_movie_id), error: null }
        case 'get_watched_with_for_user':
          return { data: b.getWatchedWithForUser(uid, args.p_user_id), error: null }
        case 'set_watched_with':
          if (!uid) return { data: null, error: pgError('permission denied for function set_watched_with', '42501') }
          return { data: b.setWatchedWith(uid, args.p_movie_id, args.p_user_ids), error: null }
        case 'remove_tag':
        case 'restore_tag':
          if (!uid) return { data: null, error: pgError(`permission denied for function ${name}`, '42501') }
          return { data: b.setTagRemoved(uid, args.p_notification_id, name === 'remove_tag'), error: null }
        case 'remove_my_mention':
          if (!uid) return { data: null, error: pgError('permission denied for function remove_my_mention', '42501') }
          return { data: b.removeMyMention(uid, args.p_review_id, args.p_comment_id ?? null), error: null }
        case 'remove_my_watched_with':
          if (!uid) return { data: null, error: pgError('permission denied for function remove_my_watched_with', '42501') }
          return { data: b.removeMyWatchedWith(uid, args.p_user_id, args.p_movie_id), error: null }
        case 'get_popular_upcoming':
          return { data: b.getPopularUpcoming(args.p_limit ?? 50), error: null }
        case 'get_leaderboard':
          return { data: b.getLeaderboard(args.p_period ?? 'weekly', args.p_category ?? 'highest', args.p_limit, args.p_genre ?? null), error: null }
        case 'claim_omdb_call':
          // Revoked from the browser's roles; only the service role may call it.
          if (!ctx.service) return { data: null, error: pgError('permission denied for function claim_omdb_call', '42501') }
          return { data: b.claimOmdbCall(args.p_limit), error: null }
        default:
          return { data: null, error: pgError(`Could not find the function public.${name}`, 'PGRST202') }
      }
    } catch (error) {
      return { data: null, error: error.code ? error : { message: error.message } }
    }
  }

  buildAuth() {
    const client = this
    const b = this.backend
    // Shared by the methods below: record the call, apply injected failures.
    const enter = async (method, args) => {
      b.log(`auth:${method}`, args)
      await Promise.resolve()
      await b.whileOpen()
      const injected = b.takeFailure(`auth:${method}`)
      if (injected) return typeof injected === 'string' ? { message: injected } : injected
      await b.gate(`auth:${method}`)
      return null
    }
    const authError = (status, message) => ({ status, message, name: 'AuthApiError' })

    return {
      onAuthStateChange(callback) {
        client.listeners.add(callback)
        Promise.resolve().then(() => callback('INITIAL_SESSION', client.session))
        return { data: { subscription: { unsubscribe: () => client.listeners.delete(callback) } } }
      },

      async getSession() {
        const error = await enter('getSession', {})
        return error ? { data: { session: null }, error } : { data: { session: client.session }, error: null }
      },

      async refreshSession() {
        const error = await enter('refreshSession', {})
        if (error) return { data: { session: null, user: null }, error }
        const user = client.session && b.users.find((u) => u.id === client.session.user.id)
        if (!user || b.failRefresh) return { data: { session: null, user: null }, error: authError(400, 'Invalid Refresh Token: Refresh Token Not Found') }
        client.setSession(b.makeSession(user), 'TOKEN_REFRESHED')
        return { data: { session: client.session, user: client.session.user }, error: null }
      },

      async signOut() {
        const error = await enter('signOut', {})
        if (error) return { error }
        client.setSession(null, 'SIGNED_OUT')
        return { error: null }
      },

      async signInWithPassword({ email, password }) {
        const error = await enter('signInWithPassword', { email })
        if (error) return { data: { user: null, session: null }, error }
        const user = b.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase())
        if (!user || user.password !== password) {
          return { data: { user: null, session: null }, error: authError(400, 'Invalid login credentials') }
        }
        if (!user.confirmed) return { data: { user: null, session: null }, error: authError(400, 'Email not confirmed') }
        const session = b.makeSession(user)
        // The browser client keeps its session and tells listeners; server-side clients just return it.
        if (client === b.browser) client.setSession(session, 'SIGNED_IN')
        else client.session = session
        return { data: { user: session.user, session }, error: null }
      },

      async setSession({ access_token, refresh_token }) {
        const error = await enter('setSession', {})
        if (error) return { data: { user: null, session: null }, error }
        const user = b.userByToken(access_token)
        if (!user) return { data: { user: null, session: null }, error: authError(401, 'invalid JWT') }
        const session = { ...b.makeSession(user), refresh_token }
        client.setSession(session, 'SIGNED_IN')
        return { data: { user: session.user, session }, error: null }
      },

      async signUp({ email, password, options = {} }) {
        const error = await enter('signUp', { email, options })
        if (error) return { data: { user: null, session: null }, error }
        if (String(password ?? '').length < 6) return { data: { user: null, session: null }, error: authError(422, 'Password should be at least 6 characters.') }
        if (b.users.some((u) => u.email.toLowerCase() === String(email).toLowerCase())) {
          if (b.hideExistingEmails) return { data: { user: { id: b.id(), identities: [] }, session: null }, error: null }
          return { data: { user: null, session: null }, error: authError(422, 'User already registered') }
        }
        // The on_auth_user_created trigger inserts the profile; a bad or taken username fails the whole sign-up.
        const username = options?.data?.username
        const taken = b.profiles.some((p) => p.username.toLowerCase() === String(username).toLowerCase())
        if (!USERNAME_PATTERN.test(username ?? '') || taken) {
          return { data: { user: null, session: null }, error: authError(500, 'Database error saving new user') }
        }
        const user = b.addUser({ username, email, password, confirmed: !b.confirmEmails })
        if (b.confirmEmails) return { data: { user: { id: user.id, email, identities: [{}] }, session: null }, error: null }
        const session = b.makeSession(user)
        client.setSession(session, 'SIGNED_IN')
        return { data: { user: session.user, session }, error: null }
      },

      // Server-side (service role) helpers used by api/ handlers.
      async getUser(token) {
        const error = await enter('getUser', {})
        if (error) return { data: { user: null }, error }
        const user = b.userByToken(token)
        return user
          ? { data: { user: { id: user.id, email: user.email, user_metadata: { username: user.username } } }, error: null }
          : { data: { user: null }, error: authError(401, 'invalid JWT: token is expired') }
      },
      admin: {
        async getUserById(id) {
          const error = await enter('getUserById', { id })
          if (error) return { data: { user: null }, error }
          const user = b.users.find((u) => u.id === id)
          return user
            ? { data: { user: { id: user.id, email: user.email } }, error: null }
            : { data: { user: null }, error: authError(404, 'User not found') }
        },
      },
    }
  }

  buildStorage() {
    const b = this.backend
    return {
      async getBucket(name) {
        return b.buckets.has(name) ? { data: { name, ...b.buckets.get(name) }, error: null } : { data: null, error: { message: 'Bucket not found' } }
      },
      async createBucket(name, options) {
        if (b.buckets.has(name)) return { data: null, error: { message: 'The resource already exists' } }
        b.buckets.set(name, options)
        return { data: { name }, error: null }
      },
      from(bucket) {
        return {
          async upload(path, bytes, options) {
            const key = `${bucket}/${path}`
            if (b.takeFailure('storage:upload')) return { data: null, error: { message: 'Upload failed' } }
            if (b.files.has(key) && !options?.upsert) return { data: null, error: { message: 'The resource already exists' } }
            b.files.set(key, { bytes, contentType: options?.contentType })
            return { data: { path }, error: null }
          },
          async remove(paths) {
            if (b.takeFailure('storage:remove')) return { data: null, error: { message: 'Remove failed' } }
            for (const path of paths) b.files.delete(`${bucket}/${path}`)
            return { data: paths.map((name) => ({ name })), error: null }
          },
          getPublicUrl(path) {
            return { data: { publicUrl: `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}` } }
          },
        }
      },
    }
  }
}

// ------------------------------------------------------------------ queries

// The column an upsert conflicts on, per table.
const UPSERT_KEYS = { movies: 'tmdb_id', movie_ratings: 'tmdb_id' }

// Table privileges for the tables whose migrations grant them explicitly
// (20261113000100_reviews_grants.sql, 20261114000000_review_discussion.sql).
// Without a matching grant the API refuses before RLS is even looked at, which
// is what "API DISABLED" in the dashboard means. (UPDATE is column-limited in
// the database; the per-column part is checked where the update runs.)
const GRANTS = {
  reviews: { anon: ['select'], authenticated: ['select', 'insert', 'update', 'delete'] },
  review_comments: { anon: ['select'], authenticated: ['select', 'insert', 'update', 'delete'] },
  reports: { anon: [], authenticated: ['insert'] },
  // 20261121000000_rate_limits.sql: RLS on, no policies, no grants. Only the trigger touches it.
  rate_limit_events: { anon: [], authenticated: [] },
  // 20261117000000_notifications.sql: read yours, and update (only seen_at / read_at).
  notifications: { anon: [], authenticated: ['select', 'update'] },
  // 20261202020000_friend_tagging.sql: read only; the triggers and functions write.
  mentions: { anon: [], authenticated: ['select'] },
  watched_with: { anon: [], authenticated: ['select'] },
}

// The profiles update grant (init migration; 20261119000000 deliberately leaves is_moderator out).
const PROFILE_UPDATE_COLUMNS = ['username', 'bio', 'pronouns', 'is_public', 'top_movies']

// Which table an embedded select (movies(...)) points at, per table.
// `count: true` is PostgREST's `table(count)`: [{ count: n }] of the rows pointing back at this one.
const EMBEDS = {
  rankings: { movies: { local: 'movie_id', foreign: 'tmdb_id', table: 'movies' } },
  watchlist: { movies: { local: 'movie_id', foreign: 'tmdb_id', table: 'movies' } },
  reviews: { review_comments: { local: 'id', foreign: 'review_id', table: 'review_comments', count: true } },
}

// The not-blank checks (20261118000000_moderation_checks.sql): only spaces,
// tabs and line breaks.
const isBlank = (text) => String(text ?? '').replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').length === 0

// A query builder like supabase-js's: chain filters, then await it.
class Query {
  constructor(client, table) {
    this.client = client
    this.backend = client.backend
    this.table = table
    this.op = 'select'
    this.cols = '*'
    this.filters = []
    this.orders = []
    this.limitTo = null
    this.expect = null // 'single' | 'maybe'
    this.returning = false
  }

  select(cols = '*') {
    if (this.op === 'select') this.cols = cols
    else {
      this.returning = true
      this.cols = cols
    }
    return this
  }

  insert(row) { this.op = 'insert'; this.row = row; return this }
  upsert(row, { onConflict } = {}) { this.op = 'upsert'; this.row = row; this.conflict = onConflict; return this }
  update(patch) { this.op = 'update'; this.patch = patch; return this }
  delete() { this.op = 'delete'; return this }

  eq(col, value) { this.filters.push((r) => r[col] === value); return this }
  is(col, value) { this.filters.push((r) => r[col] === value); return this }
  in(col, values) { this.filters.push((r) => values.includes(r[col])); return this }
  ilike(col, pattern) {
    const re = likeToRegExp(pattern)
    this.filters.push((r) => re.test(String(r[col] ?? '')))
    return this
  }

  // .or('and(a.eq.1,b.eq.2),and(a.eq.2,b.eq.1)')
  or(expression) {
    const groups = [...expression.matchAll(/and\(([^)]*)\)/g)].map((m) =>
      m[1].split(',').map((part) => {
        const [col, op, ...rest] = part.split('.')
        if (op !== 'eq') throw new Error(`fake or(): unsupported operator ${op}`)
        return [col, rest.join('.')]
      }),
    )
    this.filters.push((r) => groups.some((conds) => conds.every(([col, value]) => String(r[col]) === value)))
    return this
  }

  order(col, { ascending = true } = {}) { this.orders.push({ col, ascending }); return this }
  limit(n) { this.limitTo = n; return this }
  single() { this.expect = 'single'; return this }
  maybeSingle() { this.expect = 'maybe'; return this }

  then(resolve, reject) {
    return this.execute().then(resolve, reject)
  }

  // ---- the part that behaves like the database

  get rowsOfTable() {
    return this.backend[this.table]
  }

  // Row level security: may this user see this row?
  canSee(row, ctx) {
    if (ctx.service) return true
    const b = this.backend
    switch (this.table) {
      case 'profiles': return b.canView(ctx.uid, row.id)
      case 'rankings': return b.canView(ctx.uid, row.user_id)
      // 20261202032000: someone else's bookmark on an unreleased movie stays private.
      case 'watchlist': return (ctx.uid !== null && row.user_id === ctx.uid)
        || (b.canView(ctx.uid, row.user_id) && !((b.movies.find((m) => m.tmdb_id === row.movie_id)?.release_date ?? '') > b.todayUtc()))
      case 'friendships': return ctx.uid !== null && (row.requester_id === ctx.uid || row.addressee_id === ctx.uid)
      case 'reviews': return b.reviewVisible(ctx.uid, row)
      case 'review_comments': return b.commentVisible(ctx.uid, row)
      case 'reports': return false // nobody reads reports through the API
      case 'rate_limit_events': return false
      case 'blend_members': return b.isBlendMember(ctx.uid, row.blend_id)
      case 'blend_invites': return ctx.uid !== null && (row.inviter_id === ctx.uid || row.invitee_id === ctx.uid)
      case 'notifications': return ctx.uid !== null && row.recipient_id === ctx.uid
      case 'mentions': {
        if (ctx.uid === null) return false
        if (row.author_id === ctx.uid) return true
        if (row.mentioned_id !== ctx.uid || row.removed_at) return false
        const review = b.reviews.find((r) => r.id === row.review_id)
        if (!review || review.hidden_at || !b.reviewVisible(ctx.uid, review)) return false
        if (row.comment_id === null) return true
        const comment = b.review_comments.find((c) => c.id === row.comment_id)
        return Boolean(comment) && !comment.hidden_at
      }
      case 'watched_with': return ctx.uid !== null && (row.user_id === ctx.uid || row.friend_id === ctx.uid)
      case 'movies': return true
      case 'movie_ratings': return false // only the service role (handled above) reads it
      default: throw new Error(`fake: no RLS policy for table ${this.table}`)
    }
  }

  project(row, cols) {
    if (cols === '*') return { ...row }
    const out = {}
    for (const token of splitTopLevel(cols)) {
      const embed = /^(\w+)\((.*)\)$/s.exec(token)
      if (embed) {
        const spec = EMBEDS[this.table]?.[embed[1]]
        if (!spec) throw new Error(`fake: unknown embed ${embed[1]} on ${this.table}`)
        if (spec.count) {
          // The count runs as the caller, so RLS applies to the rows being counted.
          const ctx = this.ctxNow
          const countable = (r) => !ctx || ctx.service || spec.table !== 'review_comments' || this.backend.commentVisible(ctx.uid, r)
          out[embed[1]] = [{ count: this.backend[spec.table].filter((r) => r[spec.foreign] === row[spec.local] && countable(r)).length }]
          continue
        }
        const target = this.backend[spec.table].find((r) => r[spec.foreign] === row[spec.local])
        out[embed[1]] = target ? this.project.call({ backend: this.backend, table: spec.table }, target, embed[2]) : null
      } else out[token] = row[token]
    }
    return out
  }

  async execute() {
    const b = this.backend
    const key = `from:${this.table}:${this.op}`
    b.log(key, { cols: this.cols })
    await Promise.resolve()
    await b.whileOpen()
    const injected = b.takeFailure(key, { cols: this.cols })
    if (injected) return { data: null, error: typeof injected === 'string' ? { message: injected } : injected }
    await b.gate(key)

    const ctx = this.client.context()
    if (ctx.expired) return { data: null, error: pgError('JWT expired', 'PGRST303') }

    let rows
    try {
      rows = this.run(ctx)
    } catch (error) {
      return { data: null, error: error.code ? error : { message: error.message } }
    }

    if (this.expect) {
      if (rows.length > 1 || (this.expect === 'single' && rows.length === 0)) {
        return { data: null, error: pgError('JSON object requested, multiple (or no) rows returned', 'PGRST116') }
      }
      return { data: rows[0] ?? null, error: null }
    }
    const returnsRows = this.op === 'select' || this.returning
    return { data: returnsRows ? rows : null, error: null }
  }

  // Applies the operation and returns the affected (or selected) rows, projected.
  // New reports, comments and reviews go through the rate limit trigger first. If the
  // rest of the statement fails (flagged text, a policy, a constraint) the event it
  // recorded goes with it, as in the real transaction.
  run(ctx) {
    const kind = this.op === 'insert' && !ctx.service ? RATE_LIMITED_TABLES[this.table] : undefined
    if (!kind || ctx.uid === null) return this.runStatement(ctx)
    const grants = GRANTS[this.table]
    if (!grants.authenticated.includes('insert')) return this.runStatement(ctx) // refused before any trigger runs
    const event = this.backend.takeRateLimit(ctx.uid, kind)
    try {
      return this.runStatement(ctx)
    } catch (error) {
      const at = this.backend.rate_limit_events.indexOf(event)
      if (at !== -1) this.backend.rate_limit_events.splice(at, 1)
      throw error
    }
  }

  runStatement(ctx) {
    const b = this.backend
    this.ctxNow = ctx
    const matches = (row) => this.canSee(row, ctx) && this.filters.every((f) => f(row))
    const out = (rows) => rows.map((r) => clone(this.project(r, this.cols)))

    // Table privileges come before RLS.
    const grants = GRANTS[this.table]
    if (grants && !ctx.service) {
      const role = ctx.uid ? 'authenticated' : 'anon'
      const needed = this.op === 'upsert' ? ['insert', 'update'] : [this.op]
      if (this.returning) needed.push('select') // RETURNING reads the row back
      if (!needed.every((op) => grants[role].includes(op))) throw pgError(`permission denied for table ${this.table}`, '42501')
    }

    if (this.op === 'select') {
      let rows = this.rowsOfTable.filter(matches)
      rows = [...rows].sort((x, y) => {
        for (const { col, ascending } of this.orders) {
          if (x[col] === y[col]) continue
          return (x[col] > y[col] ? 1 : -1) * (ascending ? 1 : -1)
        }
        return 0
      })
      if (this.limitTo !== null) rows = rows.slice(0, this.limitTo)
      return out(rows)
    }

    if (this.op === 'update') {
      const allowed = (row) => {
        if (ctx.service) return true
        // Column grant: username, bio, pronouns, is_public, top_movies. Not is_moderator.
        if (this.table === 'profiles') {
          if (row.id !== ctx.uid) return false
          if (!Object.keys(this.patch).every((k) => PROFILE_UPDATE_COLUMNS.includes(k))) throw pgError('permission denied for table profiles', '42501')
          return true
        }
        // addressee accepts: only `status`, and only to 'accepted'
        if (this.table === 'friendships') return row.addressee_id === ctx.uid && Object.keys(this.patch).every((k) => k === 'status') && this.patch.status === 'accepted'
        // Column grant: the recipient may change seen_at and read_at, nothing else.
        if (this.table === 'notifications') {
          if (ctx.uid === null || row.recipient_id !== ctx.uid) return false
          if (!Object.keys(this.patch).every((k) => k === 'seen_at' || k === 'read_at')) throw pgError('permission denied for table notifications', '42501')
          return true
        }
        // Column grants: an author may change only the text and the spoiler flag.
        if (this.table === 'reviews') {
          if (ctx.uid === null || row.user_id !== ctx.uid) return false
          if (!Object.keys(this.patch).every((k) => k === 'body' || k === 'is_spoiler')) throw pgError('permission denied for table reviews', '42501')
          return true
        }
        if (this.table === 'review_comments') {
          if (ctx.uid === null || row.user_id !== ctx.uid) return false
          if (!Object.keys(this.patch).every((k) => k === 'body')) throw pgError('permission denied for table review_comments', '42501')
          return true
        }
        return false
      }
      const hit = this.rowsOfTable.filter((r) => matches(r) && allowed(r))
      // Like one SQL statement, nothing changes if any row is refused: the
      // triggers and constraints look at the new values before they are written.
      if (this.table === 'reviews' || this.table === 'review_comments') {
        const check = this.table === 'reviews' ? this.checkReviews : this.checkComments
        // before update of body: runs when the statement names body, even unchanged.
        if ('body' in this.patch && hit.length) b.checkTextTrigger(this.patch.body)
        check.call(this, hit.map((row) => ({ ...row, ...clone(this.patch) })))
      }
      for (const row of hit) Object.assign(row, clone(this.patch))
      if (this.table === 'profiles') this.checkProfiles(hit)
      if (this.table === 'friendships') for (const row of hit) b.onFriendshipChanged(row)
      if (this.table === 'reviews' || this.table === 'review_comments') {
        for (const row of hit) row.updated_at = b.now()
        // sync_mentions: after update of body (even unchanged).
        if ('body' in this.patch) for (const row of hit) b.syncMentions(this.table, row)
      }
      return out(hit)
    }

    if (this.op === 'delete') {
      const allowed = (row) =>
        ctx.service
        || (this.table === 'friendships' && ctx.uid !== null && (row.requester_id === ctx.uid || row.addressee_id === ctx.uid))
        || (this.table === 'reviews' && ctx.uid !== null && row.user_id === ctx.uid)
        || (this.table === 'watchlist' && ctx.uid !== null && row.user_id === ctx.uid)
        // the commenter, or the author of the review it is on
        || (this.table === 'review_comments' && ctx.uid !== null
          && (row.user_id === ctx.uid || b.reviews.find((r) => r.id === row.review_id)?.user_id === ctx.uid))
      const hit = this.rowsOfTable.filter((r) => matches(r) && allowed(r))
      const keep = this.rowsOfTable.filter((r) => !hit.includes(r))
      b[this.table].splice(0, b[this.table].length, ...keep)
      if (this.table === 'friendships') for (const row of hit) b.onFriendshipChanged(row)
      // on delete cascade: a review takes its comments with it, a comment its replies.
      if (this.table === 'reviews') {
        const gone = new Set(hit.map((r) => r.id))
        b.review_comments = b.review_comments.filter((c) => !gone.has(c.review_id))
        b.mentions = b.mentions.filter((m) => !gone.has(m.review_id))
      }
      if (this.table === 'review_comments') {
        const gone = new Set(hit.map((c) => c.id))
        const replies = new Set(b.review_comments.filter((c) => gone.has(c.parent_id)).map((c) => c.id))
        b.review_comments = b.review_comments.filter((c) => !gone.has(c.parent_id))
        b.mentions = b.mentions.filter((m) => !gone.has(m.comment_id) && !replies.has(m.comment_id))
      }
      return out(hit)
    }

    if (this.op === 'insert' && this.table === 'reviews') {
      // Policy: as yourself, for a movie you've ranked. Unique per user and movie.
      const row = clone(this.row)
      b.checkTextTrigger(row.body) // BEFORE triggers run ahead of the policy check
      const ranked = b.rankings.some((r) => r.user_id === ctx.uid && r.movie_id === row.movie_id)
      if (ctx.uid === null || row.user_id !== ctx.uid || !ranked) throw pgError('new row violates row-level security policy for table "reviews"', '42501')
      if (b.reviews.some((r) => r.user_id === row.user_id && r.movie_id === row.movie_id)) throw pgError('duplicate key value violates unique constraint "reviews_user_id_movie_id_key"', '23505')
      const stamp = b.now()
      const saved = { id: b.id(), user_id: row.user_id, movie_id: row.movie_id, body: row.body, is_spoiler: row.is_spoiler ?? false, created_at: stamp, updated_at: stamp, hidden_at: null, hidden_by: null, hidden_reason: null }
      this.checkReviews([saved])
      b.reviews.push(saved)
      b.syncMentions('reviews', saved)
      return out([saved])
    }

    if (this.op === 'insert' && this.table === 'review_comments') {
      // Policy: as yourself, on a review you can see. Trigger: replies go on top-level comments of the same review.
      const row = clone(this.row)
      b.checkTextTrigger(row.body) // BEFORE triggers run ahead of the policy check
      const review = b.reviews.find((r) => r.id === row.review_id)
      // The policy's subquery runs as the caller, and also requires the review not to be hidden.
      const visible = Boolean(review) && b.reviewVisible(ctx.uid, review) && !review.hidden_at
      if (ctx.uid === null || row.user_id !== ctx.uid || !visible) throw pgError('new row violates row-level security policy for table "review_comments"', '42501')
      const saved = { id: b.id(), review_id: row.review_id, user_id: row.user_id, parent_id: row.parent_id ?? null, body: row.body, created_at: null, updated_at: null, hidden_at: null, hidden_by: null, hidden_reason: null }
      this.checkComments([saved])
      if (saved.parent_id !== null) {
        // The trigger runs as the caller: a parent they can't see is "not found".
        const parent = b.review_comments.find((c) => c.id === saved.parent_id && b.commentVisible(ctx.uid, c))
        if (!parent) throw pgError('Reply target not found', '23503')
        if (parent.parent_id !== null) throw pgError("Replies can't have replies", '23514')
        if (parent.review_id !== saved.review_id) throw pgError('Reply must be on the same review', '23514')
        if (parent.hidden_at) throw pgError("Can't reply to a hidden comment", '23514')
      }
      saved.created_at = saved.updated_at = b.now()
      b.review_comments.push(saved)
      b.onCommentInserted(saved) // review_comments_notify runs before review_comments_sync_mentions (name order)
      b.syncMentions('review_comments', saved)
      return out([saved])
    }

    if (this.op === 'insert' && this.table === 'watchlist') {
      // Policy: only your own row; movie_id has a foreign key to movies; (user_id, movie_id) is the primary key.
      const row = clone(this.row)
      if (ctx.uid === null || row.user_id !== ctx.uid) throw pgError('new row violates row-level security policy for table "watchlist"', '42501')
      if (!b.movies.some((m) => m.tmdb_id === row.movie_id)) throw pgError('insert or update on table "watchlist" violates foreign key constraint "watchlist_movie_id_fkey"', '23503')
      if (b.watchlist.some((r) => r.user_id === row.user_id && r.movie_id === row.movie_id)) throw pgError('duplicate key value violates unique constraint "watchlist_pkey"', '23505')
      const saved = { user_id: row.user_id, movie_id: row.movie_id, added_at: b.now() }
      b.watchlist.push(saved)
      return out([saved])
    }

    if (this.op === 'insert' && this.table === 'reports') {
      // Policy: as yourself, about a review or comment you can see.
      const row = clone(this.row)
      // Trigger fill_report_snapshot (BEFORE INSERT). First the cooldown: the
      // caller's own earlier report on this target, resolved less than a day ago
      // (it counts from when it was resolved; an open one has no resolved_at).
      if (ctx.uid !== null && b.reports.some((r) => r.reporter_id === ctx.uid && r.target_type === row.target_type && r.target_id === row.target_id
        && r.resolved_at && new Date(r.resolved_at).getTime() > b.nowMs() - REPORT_COOLDOWN_MS)) {
        throw pgError('report_cooldown', 'P0001')
      }
      // Then it copies what was reported from the real row and ignores what the
      // client sent for those columns.
      const target = row.target_type === 'review'
        ? b.reviews.find((r) => r.id === row.target_id)
        : b.review_comments.find((c) => c.id === row.target_id)
      if (target && target.user_id === row.reporter_id) throw pgError('cannot_report_self', '42501')
      const snapshot = {
        target_user_id: target?.user_id ?? null,
        review_id: target ? (row.target_type === 'review' ? target.id : target.review_id) : null,
        target_body: target?.body ?? null,
        status: 'open',
        resolved_by: null,
        resolved_at: null,
      }
      const seen = (list, check) => list.some((x) => x.id === row.target_id && check(x))
      const visible = row.target_type === 'review'
        ? seen(b.reviews, (r) => b.reviewVisible(ctx.uid, r))
        : row.target_type === 'comment'
          ? seen(b.review_comments, (c) => b.commentVisible(ctx.uid, c))
          : false
      if (ctx.uid === null || row.reporter_id !== ctx.uid || !visible) throw pgError('new row violates row-level security policy for table "reports"', '42501')
      const length = [...(row.reason ?? '')].length
      if (length < 1 || length > 500) throw pgError('new row for relation "reports" violates check constraint "reports_reason_check"', '23514')
      if (isBlank(row.reason)) throw pgError('new row for relation "reports" violates check constraint "reports_reason_not_blank"', '23514')
      // The partial unique index: one OPEN report per person per post.
      if (b.reports.some((r) => r.status === 'open' && r.reporter_id === row.reporter_id && r.target_type === row.target_type && r.target_id === row.target_id)) {
        throw pgError('duplicate key value violates unique constraint "reports_one_open_per_reporter_idx"', '23505')
      }
      const saved = { id: b.id(), reporter_id: row.reporter_id, target_type: row.target_type, target_id: row.target_id, reason: row.reason, created_at: b.now(), ...snapshot }
      b.reports.push(saved)
      return out([saved])
    }

    if (this.op === 'insert' || this.op === 'upsert') {
      if (!ctx.service) throw pgError(`new row violates row-level security policy for table "${this.table}"`, '42501')
      const key = UPSERT_KEYS[this.table]
      if (!key) throw new Error(`fake: insert into ${this.table} isn't supported`)
      const row = clone(this.row)
      const at = this.rowsOfTable.findIndex((r) => r[key] === row[key])
      if (at !== -1 && this.op === 'insert') throw pgError('duplicate key value violates unique constraint', '23505')
      if (at !== -1) Object.assign(this.rowsOfTable[at], row)
      else this.rowsOfTable.push(row)
      return out([this.rowsOfTable.find((r) => r[key] === row[key])])
    }
    throw new Error(`fake: unsupported operation ${this.op}`)
  }

  // The body check on comments: 1 to 2000 characters.
  checkComments(rows) {
    for (const row of rows) {
      const length = [...row.body].length
      if (length < 1 || length > 2000) throw pgError('new row for relation "review_comments" violates check constraint "review_comments_body_check"', '23514')
      if (isBlank(row.body)) throw pgError('new row for relation "review_comments" violates check constraint "review_comments_body_not_blank"', '23514')
    }
  }

  // The body check on reviews: 1 to 2000 characters.
  checkReviews(rows) {
    for (const row of rows) {
      const length = [...row.body].length
      if (length < 1 || length > 2000) throw pgError('new row for relation "reviews" violates check constraint "reviews_body_check"', '23514')
      if (isBlank(row.body)) throw pgError('new row for relation "reviews" violates check constraint "reviews_body_not_blank"', '23514')
    }
  }

  // Check constraints on profiles (see the init migration).
  checkProfiles(rows) {
    for (const row of rows) {
      if (row.bio !== null && [...row.bio].length > 300) throw pgError('new row for relation "profiles" violates check constraint "profiles_bio_check"', '23514')
      if (row.pronouns !== null && [...row.pronouns].length > 30) throw pgError('new row for relation "profiles" violates check constraint "profiles_pronouns_check"', '23514')
    }
  }
}
