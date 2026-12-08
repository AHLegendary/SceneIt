// Movie Blend data for the signed-in user, stored in Supabase.
//
// Same shape as src/lib/friends.js: UI code calls these functions instead of
// talking to Supabase, and this module keeps an in-memory copy of the user's
// blends and open invites so React can read it synchronously. One blend's
// members and recommendations are fetched when its page opens.
//
// The rules (15 rankings, friends only, 5 members, the owner leaving disbands it,
// only the owner renames, removes members and invites) live in the database,
// see supabase/migrations/20261104000000_movie_blends.sql and
// 20261202010000_blend_management.sql. The constants here only decide what
// the UI offers.
//
// Compatibility, poster previews and recommendations come from the server
// (api/blends/summary.js for every blend at once, api/blends/recommendations.js
// for one), because they need every member's rankings.

import { movieFromDb } from '../../lib/localStore.js'
import { supabase } from '../../lib/supabase.js'
import { getState as getAccount, subscribe as subscribeAccount } from '../../lib/supabaseStore.js'

export const BLEND_MAX_MEMBERS = 5
export const BLEND_MIN_RANKINGS = 15
// Keep in step with public.blend_name_max() in 20261202010000_blend_management.sql.
export const BLEND_NAME_MAX = 40

export const LOAD_ERROR = "Couldn't load your blends. Check your connection and try again."
export const DETAIL_ERROR = "Couldn't load this blend. Check your connection and try again."
export const CREATE_ERROR = "Couldn't create the blend. Check your connection and try again."
export const INVITE_ERROR = "Couldn't send that invite. Check your connection and try again."
export const RESPOND_ERROR = "Couldn't answer that invite. Check your connection and try again."
export const LEAVE_ERROR = "Couldn't leave the blend. Check your connection and try again."
export const MANAGE_ERROR = "Couldn't save that change. Check your connection and try again."
export const SUMMARY_ERROR = "Couldn't load compatibility and previews."
export const BLEND_GONE = 'That blend no longer exists.'

// What the database's error messages mean to the user.
const ERROR_MESSAGES = {
  not_enough_rankings: `You need at least ${BLEND_MIN_RANKINGS} ranked movies to create a blend. Rank a few more and try again.`,
  friend_required: 'Pick at least one friend to invite.',
  invalid_user: "You can't invite that person.",
  not_friends: 'You can only invite your friends.',
  not_blend_owner: 'Only the blend owner can manage this blend.',
  blend_full: `This blend is full. A blend can have up to ${BLEND_MAX_MEMBERS} people.`,
  already_member: "They're already in this blend.",
  already_invited: "They've already been invited.",
  invite_invalid: 'This invite is no longer valid.',
  invite_expired: 'This invite has expired. Ask for a new one.',
  blend_not_found: BLEND_GONE,
  name_invalid: `A blend name needs a visible character and can be up to ${BLEND_NAME_MAX} characters.`,
  cannot_remove_owner: "The owner can't be removed. Leaving disbands the blend instead.",
  not_member: "They're no longer in this blend.",
}

// An error with a user-facing message. `code` is the database's error when it
// meant something specific, or null for connection and unexpected failures.
export class BlendError extends Error {
  constructor(message, code = null) {
    super(message)
    this.name = 'BlendError'
    this.code = code
  }
}

export function toBlendError(error, fallback) {
  const code = error?.message
  return Object.hasOwn(ERROR_MESSAGES, code ?? '')
    ? new BlendError(ERROR_MESSAGES[code], code)
    : new BlendError(fallback)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// status:
//   'signed-out' nobody is logged in
//   'loading'    loading after login
//   'ready'      loaded
//   'error'      load failed (error has the message)
// notice is a one-time message for the blends page, like a blend that vanished.
const SIGNED_OUT = { status: 'signed-out', userId: null, blends: [], invites: [], error: null, notice: null }
let state = SIGNED_OUT
const listeners = new Set()

function setState(patch) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

// ------------------------------------------------------------------ reads

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getBlendsState() {
  return state
}

export function setBlendNotice(notice) {
  setState({ notice })
}

// ------------------------------------------------------------------ row mapping

export function rowsToBlends(rows) {
  return (rows ?? []).map((row) => ({
    id: row.blend_id,
    name: row.name ?? null,
    ownerId: row.owner_id,
    ownerUsername: row.owner_username,
    memberIds: row.member_ids ?? [],
    memberUsernames: row.member_usernames ?? [],
    memberCount: Number(row.member_count),
    joinedAt: row.joined_at,
  }))
}

// What a blend is called: the owner's name for it, or its members' names
// (what every blend was called before names existed).
export function blendDisplayName(name, usernames = []) {
  return name?.trim() || usernames.filter(Boolean).join(', ') || 'Movie Blend'
}

// Invites still open at `now`. The server leaves out expired ones, but a page
// left open can outlive an invite.
export function openInvites(invites, now = Date.now()) {
  return (invites ?? []).filter((invite) => {
    const t = new Date(invite.expiresAt).getTime()
    return Number.isNaN(t) || t > now
  })
}

export function rowsToInvites(rows) {
  return (rows ?? []).map((row) => ({
    id: row.invite_id,
    blendId: row.blend_id,
    inviterUsername: row.inviter_username,
    memberCount: Number(row.member_count),
    expiresAt: row.expires_at,
  }))
}

export function rowsToMembers(rows) {
  return (rows ?? []).map((row) => ({
    id: row.user_id,
    username: row.username,
    isOwner: Boolean(row.is_owner),
    joinedAt: row.joined_at,
  }))
}

export function rowsToSentInvites(rows) {
  return (rows ?? []).map((row) => ({
    id: row.invite_id,
    inviteeId: row.invitee_id,
    username: row.invitee_username,
    status: row.status,
    expiresAt: row.expires_at ?? null,
  }))
}

// movieFromDb remembers movies outside the catalog, so the existing details
// view can open them by id. Rows we can't build a movie for are skipped.
// Rows come from /api/blends/recommendations.
export function rowsToRecommendations(rows) {
  const out = []
  for (const row of rows ?? []) {
    const movie = movieFromDb(row.movie ?? {})
    if (!movie) continue
    out.push({
      movie,
      lovedCount: Number(row.lovedCount),
      lovedBy: Array.isArray(row.lovedBy) ? row.lovedBy : [],
      memberCount: Number(row.memberCount),
      because: row.because ?? null,
    })
  }
  return out
}

// ------------------------------------------------------------------ loading

// Reloads blends and invites. Never throws: a failure puts the store in
// 'error' so the page can offer a retry.
let blendLoad = 0

export async function loadBlends() {
  const userId = state.userId
  if (!userId) return
  const load = ++blendLoad
  const [blends, invites] = await Promise.all([
    supabase.rpc('get_my_blends'),
    supabase.rpc('get_my_blend_invites'),
  ])
  if (load !== blendLoad || state.userId !== userId) return
  if (blends.error || invites.error) setState({ status: 'error', error: LOAD_ERROR })
  else {
    setState({
      status: 'ready',
      blends: rowsToBlends(blends.data),
      invites: rowsToInvites(invites.data),
      error: null,
    })
    loadSummaries()
  }
}

// ------------------------------------------------------------------ summaries
// Compatibility and poster previews for the overview's cards, one request for
// every blend (api/blends/summary.js). Kept apart from the main state so a
// slow or failed summary never holds up the list itself.
//   status: 'idle' | 'loading' | 'ready' | 'error'
//   byId:   blend id -> { compatibility, preview: [movie], total }

const NO_SUMMARIES = { status: 'idle', byId: {}, userId: null }
let summaries = NO_SUMMARIES
const summaryListeners = new Set()

function setSummaries(next) {
  summaries = next
  summaryListeners.forEach((fn) => fn())
}

export function subscribeSummaries(listener) {
  summaryListeners.add(listener)
  return () => summaryListeners.delete(listener)
}

export function getSummaries() {
  return summaries
}

export function rowsToSummaries(rows) {
  const byId = {}
  for (const row of rows ?? []) {
    if (!row?.id) continue
    byId[row.id] = {
      compatibility: row.compatibility ?? null,
      preview: (row.preview ?? []).map((m) => movieFromDb(m)).filter(Boolean),
      total: Number(row.total) || 0,
    }
  }
  return byId
}

async function authorizedGet(url) {
  try {
    const { data } = await supabase.auth.getSession()
    const token = data?.session?.access_token
    if (!token) return { data: null, error: { message: 'no session' } }
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const json = await response.json().catch(() => ({}))
    if (!response.ok) return { data: null, error: { message: json.error ?? `HTTP ${response.status}` } }
    return { data: json, error: null }
  } catch (error) {
    return { data: null, error }
  }
}

// Never throws. Keeps the last good summaries on screen while reloading.
let summaryLoad = 0

export async function loadSummaries() {
  const userId = state.userId
  if (!userId) return
  const load = ++summaryLoad
  const keep = summaries.userId === userId ? summaries.byId : {}
  setSummaries({ status: 'loading', byId: keep, userId })
  const { data, error } = await authorizedGet('/api/blends/summary')
  if (load !== summaryLoad || state.userId !== userId) return
  if (error) setSummaries({ status: 'error', byId: keep, userId })
  else setSummaries({ status: 'ready', byId: rowsToSummaries(data?.blends), userId })
}

function onAccountChange() {
  const userId = getAccount().user?.id ?? null
  if (userId === state.userId) return
  if (!userId) {
    setState(SIGNED_OUT)
    setSummaries(NO_SUMMARIES)
    return
  }
  setState({ ...SIGNED_OUT, status: 'loading', userId })
  loadBlends()
}

let started = false

// Starts following login state. Call once at app startup, after startAuth().
export function startBlends() {
  if (started) return
  started = true
  subscribeAccount(onAccountChange)
  onAccountChange()
}

// Recommendations are worked out by the server, which can read every member's
// rankings (see api/blends/recommendations.js). Returns { data, error } like
// the RPCs, with error.message 'blend_not_found' when the blend is gone.
async function fetchRecommendations(blendId) {
  return authorizedGet(`/api/blends/recommendations?id=${encodeURIComponent(blendId)}`)
}

// One blend's page: { members, sentInvites, recommendations, compatibility }, or null when the
// blend doesn't exist or the user isn't in it. Throws a BlendError on failure.
export async function fetchBlendDetail(blendId) {
  if (typeof blendId !== 'string' || !UUID.test(blendId)) return null
  const args = { p_blend_id: blendId }
  const [members, sentInvites, recommendations] = await Promise.all([
    supabase.rpc('get_blend_members', args),
    supabase.rpc('get_blend_sent_invites', args),
    fetchRecommendations(blendId),
  ])
  const failed = members.error || sentInvites.error
  if (failed) throw toBlendError(failed, DETAIL_ERROR)
  if (!members.data?.length) return null
  if (recommendations.error) throw toBlendError(recommendations.error, DETAIL_ERROR)
  return {
    members: rowsToMembers(members.data),
    sentInvites: rowsToSentInvites(sentInvites.data),
    recommendations: rowsToRecommendations(recommendations.data?.results),
    compatibility: recommendations.data?.compatibility ?? null,
  }
}

// ------------------------------------------------------------------ writes

async function call(name, args, fallback) {
  if (!state.userId) throw new BlendError('Log in to use Movie Blend.')
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw toBlendError(error, fallback)
  return data
}

// Creates a blend and invites these friends. Returns the new blend's id.
export async function createBlend(friendIds) {
  const id = await call('create_blend', { p_friend_ids: friendIds }, CREATE_ERROR)
  await loadBlends()
  return id
}

export async function inviteToBlend(blendId, userId) {
  return call('invite_to_blend', { p_blend_id: blendId, p_user_id: userId }, INVITE_ERROR)
}

// Accepts or declines. Returns the blend's id. The list reloads either way, so
// an invite that turned out to be invalid disappears.
export async function respondToInvite(inviteId, accept) {
  try {
    return await call('respond_to_blend_invite', { p_invite_id: inviteId, p_accept: accept }, RESPOND_ERROR)
  } finally {
    await loadBlends()
  }
}

// Returns 'left', or 'deleted' when the owner left and the blend was disbanded.
export async function leaveBlend(blendId) {
  const result = await call('leave_blend', { p_blend_id: blendId }, LEAVE_ERROR)
  await loadBlends()
  return result
}

// Invisible format characters (zero-width space, joiners, BOM, soft hyphen,
// direction marks...) and whitespace, which add nothing you can see. Keep in
// step with public.blend_name_visible() in 20261202010100_blend_management_fixes.sql.
const INVISIBLE = /[\s\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]|\u034F|\p{Variation_Selector}/gu

// A blend name cleaned the way the database cleans it, and whether it's
// allowed. Length is in characters (code points), like Postgres's
// char_length, so an emoji counts once, not as two UTF-16 units.
export function checkBlendName(name) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim()
  const length = [...clean].length
  if (!clean) return { clean, length, ok: true }
  const visible = clean.replace(INVISIBLE, '') !== ''
  return { clean, length, ok: visible && length <= BLEND_NAME_MAX, visible }
}

// Owner only (the database checks). Blank goes back to the members' names.
// Returns the saved name, or null for the default.
export async function renameBlend(blendId, name) {
  const { clean, ok } = checkBlendName(name)
  if (!ok) throw new BlendError(ERROR_MESSAGES.name_invalid, 'name_invalid')
  const saved = await call('rename_blend', { p_blend_id: blendId, p_name: clean }, MANAGE_ERROR)
  await loadBlends()
  return saved ?? null
}

// Owner only. Compatibility and previews change with the members, so the
// overview's summaries reload too (loadBlends does that).
export async function removeBlendMember(blendId, userId) {
  await call('remove_blend_member', { p_blend_id: blendId, p_user_id: userId }, MANAGE_ERROR)
  await loadBlends()
}

// Owner only. Takes back an invite nobody has answered yet.
export async function cancelBlendInvite(inviteId) {
  await call('cancel_blend_invite', { p_invite_id: inviteId }, MANAGE_ERROR)
}
