import { useEffect, useRef, useState } from 'react'
import { embedUrl, isEmbeddable } from '../../lib/trailerPick.js'
import { useTrailerLookup } from '../../lib/useTrailer.js'

const HOVER_DELAY = 400
const PREVIEW_START_SECONDS = 15
let activePreview
let playerApi

function loadPlayerApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT.Player)
  if (playerApi) return playerApi

  playerApi = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true

    const previous = window.onYouTubeIframeAPIReady
    function restore() {
      clearTimeout(timeout)
      window.onYouTubeIframeAPIReady = previous
    }
    function fail() {
      restore()
      script.remove()
      reject(new Error('YouTube player API unavailable'))
    }
    const timeout = setTimeout(fail, 8000)
    script.onerror = fail
    window.onYouTubeIframeAPIReady = () => {
      restore()
      resolve(window.YT.Player)
      previous?.()
    }
    document.head.append(script)
  }).catch((error) => {
    playerApi = undefined
    throw error
  })
  return playerApi
}

export default function useHoverTrailer(tmdbId) {
  const hostRef = useRef(null)
  const stopPlayback = useRef(null)
  const hoverStartedAt = useRef(0)
  const pointerInside = useRef(false)
  const [hovered, setHovered] = useState(false)
  const { trailer } = useTrailerLookup(tmdbId, hovered)

  function stop() {
    pointerInside.current = false
    stopPlayback.current?.()
    setHovered(false)
  }

  function enter(event) {
    if (event.pointerType !== 'mouse' || !tmdbId) return
    if (!window.matchMedia?.('(any-hover: hover)').matches) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    pointerInside.current = true
    hoverStartedAt.current = performance.now()
    setHovered(true)
    // Load the API during hover intent so the embed can start sooner.
    loadPlayerApi().catch(() => {})
  }

  useEffect(() => {
    const host = hostRef.current
    if (!host || !tmdbId || !hovered || !trailer || !pointerInside.current) return undefined
    const embed = embedUrl(trailer, { autoplay: false, origin: window.location.origin })
    if (!embed) return undefined

    const url = new URL(embed)
    url.searchParams.set('start', String(PREVIEW_START_SECONDS))
    url.searchParams.set('controls', '0')
    url.searchParams.set('disablekb', '1')
    url.searchParams.set('fs', '0')

    const { clientWidth: width, clientHeight: height } = host
    if (!width || !height || document.hidden) return undefined

    // Keep the embed viewport at YouTube's minimum size while fitting the artwork slot.
    const scale = Math.min(1, width / 200, height / 200)
    const frame = document.createElement('iframe')
    frame.src = url.href
    frame.title = 'Trailer preview'
    frame.tabIndex = -1
    frame.allow = 'autoplay; encrypted-media'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.style.width = `${Math.ceil(width / scale)}px`
    frame.style.height = `${Math.ceil(height / scale)}px`
    frame.style.transform = `scale(${scale})`
    let cancelled = false
    let player
    let playTimer
    let playbackStarted = false
    let triedMuted = false
    const alternateKeys = (trailer.alternateKeys ?? []).filter((key) => isEmbeddable({ ...trailer, key }))
    function tryAlternate(target) {
      if (cancelled || !pointerInside.current || document.hidden || playbackStarted) return cancel()
      const key = alternateKeys.shift()
      if (!key) return cancel()
      target.loadVideoById({ videoId: key, startSeconds: PREVIEW_START_SECONDS })
    }
    function cancel() {
      if (cancelled) return
      cancelled = true
      clearTimeout(timeout)
      clearTimeout(playTimer)
      delete host.dataset.playing
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('resize', cancel)
      if (activePreview === cancel) activePreview = undefined
      if (stopPlayback.current === cancel) stopPlayback.current = null
      try {
        player?.destroy()
      } finally {
        frame.remove()
      }
    }
    function onVisibilityChange() {
      if (document.hidden) cancel()
    }

    const timeout = setTimeout(cancel, 8000)
    activePreview?.()
    activePreview = cancel
    stopPlayback.current = cancel
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('resize', cancel)
    host.append(frame)

    loadPlayerApi().then((Player) => {
      if (cancelled) return
      player = new Player(frame, {
        events: {
          onReady: ({ target }) => {
            if (cancelled) return
            playTimer = setTimeout(() => {
              if (cancelled || !pointerInside.current || document.hidden) return cancel()
              target.unMute()
              target.playVideo()
            }, Math.max(0, HOVER_DELAY - (performance.now() - hoverStartedAt.current)))
          },
          onStateChange: ({ data, target }) => {
            if (cancelled) return
            const states = window.YT.PlayerState
            if (data === states.PLAYING) {
              playbackStarted = true
              clearTimeout(timeout)
              host.dataset.playing = ''
            } else if (data === states.ENDED) {
              tryAlternate(target)
            } else if (data === states.PAUSED && playbackStarted) {
              cancel()
            } else {
              delete host.dataset.playing
            }
          },
          onAutoplayBlocked: ({ target }) => {
            if (cancelled || !pointerInside.current || document.hidden || triedMuted) return cancel()
            triedMuted = true
            target.mute()
            target.playVideo()
          },
          onError: ({ data, target }) => {
            // Restricted uploads can have another official version available.
            if (![2, 5, 100, 101, 150].includes(data)) return cancel()
            tryAlternate(target)
          },
        },
      })
    }).catch(cancel)
    return cancel
  }, [tmdbId, hovered, trailer])

  return { hostRef, enter, stop }
}
