// Trailer lookups for the UI (through /api/movies/videos; TMDb is only ever
// called by the server). Lookups that start close together are sent as one
// request (a row of cards hovered or scrolled into view is one call, not one
// per card), answers are cached for the session, "no trailer" answers for a
// shorter time, and failures not at all, so the next try asks again.

import { languageOf } from './trailerPick.js'

const BATCH_MS = 40
const MAX_BATCH = 20 // the server's limit
const NONE_TTL_MS = 30 * 60 * 1000

const cache = new Map() // tmdbId -> { trailer, at }
// tmdbId -> { promise, resolve, reject, callers, sent }: lookups queued or on the way.
const pending = new Map()
let queue = new Set() // ids waiting for the next batch
let timer = null

// For tests.
export function resetTrailerCache() {
  cache.clear()
  pending.clear()
  queue = new Set()
  if (timer) clearTimeout(timer)
  timer = null
}

function viewerLanguage() {
  return languageOf(typeof navigator !== 'undefined' ? navigator.language : 'en')
}

// What's already known, synchronously: a trailer, null (none), or undefined (not known yet).
export function peekTrailer(tmdbId) {
  const hit = cache.get(Number(tmdbId))
  if (!hit) return undefined
  if (!hit.trailer && Date.now() - hit.at > NONE_TTL_MS) {
    cache.delete(Number(tmdbId))
    return undefined
  }
  return hit.trailer
}

// The trailer for a movie (see trailerPick.js), or null when it has none.
// Rejects if the lookup failed. An AbortSignal lets a caller give up (say the
// pointer left the card): its promise rejects with an AbortError, and if no
// one else is waiting and the batch hasn't gone out yet, the id is dropped
// from it, so stale lookups are never sent.
export function getTrailer(tmdbId, { signal } = {}) {
  const id = Number(tmdbId)
  if (!Number.isInteger(id) || id <= 0) return Promise.resolve(null)
  const known = peekTrailer(id)
  if (known !== undefined) return Promise.resolve(known)
  if (signal?.aborted) return Promise.reject(abortError())

  const entry = pending.get(id) ?? enqueue(id)
  entry.callers += 1
  return new Promise((resolve, reject) => {
    let done = false
    const finish = () => {
      if (done) return false
      done = true
      entry.callers -= 1
      signal?.removeEventListener('abort', onAbort)
      return true
    }
    function onAbort() {
      if (!finish()) return
      reject(abortError())
      if (entry.callers === 0 && !entry.sent) {
        queue.delete(id)
        pending.delete(id)
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    entry.promise.then(
      (value) => finish() && resolve(value),
      (error) => finish() && reject(error),
    )
  })
}

function abortError() {
  const error = new Error('Trailer lookup cancelled')
  error.name = 'AbortError'
  return error
}

function enqueue(id) {
  const entry = { callers: 0, sent: false }
  entry.promise = new Promise((resolve, reject) => {
    entry.resolve = resolve
    entry.reject = reject
  })
  entry.promise.catch(() => {})
  pending.set(id, entry)
  queue.add(id)
  if (!timer) timer = setTimeout(flush, BATCH_MS)
  return entry
}

function flush() {
  timer = null
  const ids = [...queue]
  queue = new Set()
  for (const id of ids) pending.get(id).sent = true
  for (let i = 0; i < ids.length; i += MAX_BATCH) send(ids.slice(i, i + MAX_BATCH))
}

async function send(ids) {
  const settle = (id, ok, value) => {
    const entry = pending.get(id)
    pending.delete(id)
    if (entry) (ok ? entry.resolve : entry.reject)(value)
  }
  try {
    const response = await fetch(`/api/movies/videos?ids=${ids.join(',')}&lang=${viewerLanguage()}`)
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || "Couldn't load trailers.")
    const results = body.results ?? {}
    const now = Date.now()
    for (const id of ids) {
      if (Object.hasOwn(results, String(id))) {
        const trailer = results[id] ?? null
        cache.set(id, { trailer, at: now })
        settle(id, true, trailer)
      } else {
        settle(id, false, new Error("Couldn't load the trailer."))
      }
    }
  } catch (error) {
    for (const id of ids) settle(id, false, error)
  }
}

// Asks for every movie of a row at once (one batched request; cached ones are
// skipped), so hovering a card later finds its answer already there.
// Failures are ignored: hovering the card tries again.
export function prefetchTrailers(tmdbIds) {
  for (const id of new Set(tmdbIds)) {
    if (peekTrailer(id) === undefined) getTrailer(id).catch(() => {})
  }
}
