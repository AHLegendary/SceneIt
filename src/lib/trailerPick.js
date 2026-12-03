// Picking and embedding a movie's trailer. Pure functions, shared by the
// server (api/movies/videos.js) and the app, so no browser or React imports.
//
// Only YouTube is allowed: it's what TMDb lists for nearly every movie, and
// its privacy-enhanced embed (youtube-nocookie.com) is an official, supported
// way to show a video on another site. Nothing is downloaded or stored.

const YOUTUBE_KEY = /^[A-Za-z0-9_-]{11}$/
export const ALLOWED_SITES = ['YouTube']
export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com'

// A TMDb video we may embed: an allowed site and a well-formed key.
export function isEmbeddable(video) {
  return Boolean(video && ALLOWED_SITES.includes(video.site) && typeof video.key === 'string' && YOUTUBE_KEY.test(video.key))
}

// "en-US" / "fr" / anything -> a two-letter language code, "en" if unclear.
export function languageOf(locale) {
  const code = String(locale ?? '').slice(0, 2).toLowerCase()
  return /^[a-z]{2}$/.test(code) ? code : 'en'
}

// From TMDb's /movie/{id}/videos results, the one trailer to offer, or null:
//   1. an official Trailer in the viewer's language
//   2. any other official Trailer
//   3. an official Teaser
// Only official videos: unofficial trailers or teasers, clips, featurettes,
// etc. are never picked. Within a
// tier the sharpest, then the newest, wins. Returns only what the app needs.
export function pickTrailer(results, lang = 'en') {
  return pickTrailerOptions(results, lang)[0] ?? null
}

export function pickTrailerOptions(results, lang = 'en') {
  const videos = (Array.isArray(results) ? results : []).filter(isEmbeddable)
  const tiers = [
    (v) => v.type === 'Trailer' && v.official === true && v.iso_639_1 === lang,
    (v) => v.type === 'Trailer' && v.official === true,
    (v) => v.type === 'Teaser' && v.official === true,
  ]
  const unique = new Map()
  for (const fits of tiers) {
    for (const video of videos.filter(fits).sort(byQuality)) {
      if (!unique.has(video.key)) unique.set(video.key, toTrailer(video))
    }
  }
  return [...unique.values()]
}

function byQuality(a, b) {
  const size = (Number(b.size) || 0) - (Number(a.size) || 0)
  if (size) return size
  return String(b.published_at ?? '').localeCompare(String(a.published_at ?? ''))
}

function toTrailer(v) {
  return {
    key: v.key,
    site: v.site,
    name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 120) : v.type,
    type: v.type,
    official: v.official === true,
    language: v.iso_639_1 ?? null,
  }
}

// The player URL. Starts muted when it autoplays (browsers allow muted
// autoplay after a click; the viewer unmutes with the player's own controls).
// With autoplay off (reduced motion) the viewer presses play in the player.
export function embedUrl(trailer, { autoplay = true, origin = null } = {}) {
  if (!isEmbeddable(trailer)) return null
  const params = new URLSearchParams({ rel: '0', playsinline: '1', enablejsapi: '1' })
  if (autoplay) {
    params.set('autoplay', '1')
    params.set('mute', '1')
  }
  if (origin) params.set('origin', origin)
  return `${EMBED_ORIGIN}/embed/${trailer.key}?${params}`
}

// The same video on YouTube itself, for when the embed can't play.
export function watchUrl(trailer) {
  return isEmbeddable(trailer) ? `https://www.youtube.com/watch?v=${trailer.key}` : null
}

// What the YouTube player's error codes mean for the viewer.
export function embedErrorMessage(code) {
  if (code === 101 || code === 150 || code === 153) return "The trailer's owner doesn't allow it to play here."
  if (code === 100) return 'This trailer was removed or made private.'
  if (code === 2 || code === 5) return "This trailer can't play in this browser."
  if (code === 'offline') return "You're offline, so the trailer can't load."
  return "This trailer couldn't play here."
}
