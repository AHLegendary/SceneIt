import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, FakeBackend, launch, ready, screen, waitFor, within } from './helpers/harness.js'

// Trailer preview on the Home glass cards and "Watch trailer" in the details
// panel. TMDb is the FakeBackend's (videos set per movie); the real
// api/movies/videos.js handler runs in between.

let backend
let alice

const official = (key, extra = {}) => ({ key, site: 'YouTube', type: 'Trailer', official: true, iso_639_1: 'en', name: 'Official Trailer', size: 1080, ...extra })

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  backend.addTmdbMovie({ id: 970001, title: 'Trend One', year: 2025, trending: true })
  backend.addTmdbMovie({ id: 970002, title: 'Trend Two', year: 2024, trending: true })
  backend.addTmdbMovie({ id: 970003, title: 'Trend Three', year: 2023, trending: true })
  backend.setTmdbVideos(970001, [official('aaaaaaaaaaa'), official('zzzzzzzzzzz', { type: 'Clip' })])
  backend.setTmdbVideos(970002, [official('bbbbbbbbbbb', { official: false })]) // only an unofficial one: no trailer
  backend.setTmdbVideos(970003, [official('ccccccccccc', { type: 'Teaser', name: 'Teaser' })])
})

async function open({ as = alice } = {}) {
  const app = await launch({ backend, as, hash: '#/home' })
  await ready({ loggedIn: Boolean(as) })
  await waitFor(() => expect(trendingCard('Trend One (2025)')).toBeTruthy())
  return app
}

const trending = () => document.querySelector('section.row-section[aria-label="Trending Now"]')
const trendingCard = (name) => within(trending()).queryByRole('button', { name })
const videoCalls = () => backend.callsTo('fetch:GET /api/movies/videos')
const trailerDialog = (name) => screen.queryByRole('dialog', { name })

describe('on a Home card', () => {
  let playerEvents

  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(any-hover: hover)',
      addEventListener() {},
      removeEventListener() {},
    }))
    vi.stubGlobal('YT', {
      PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 },
      Player: class {
        constructor(_frame, { events }) {
          playerEvents = events
          queueMicrotask(() => events.onReady({ target: this }))
        }

        unMute() {}
        playVideo() { playerEvents.onStateChange({ data: 1 }) }
        destroy() {}
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function previewHost(name) {
    const host = trendingCard(name).querySelector('.ch-trailer-preview')
    Object.defineProperties(host, {
      clientWidth: { value: 250 },
      clientHeight: { value: 165 },
    })
    return host
  }

  it('plays the official embed inline without a play button and stops on leave', async () => {
    const { user } = await open()
    const card = trendingCard('Trend One (2025)')
    const host = previewHost('Trend One (2025)')
    expect(host.querySelector('iframe')).toBeNull()
    await user.hover(card)
    await waitFor(() => expect(host.hasAttribute('data-playing')).toBe(true))
    const url = new URL(host.querySelector('iframe').src)
    expect(url.origin).toBe('https://www.youtube-nocookie.com')
    expect(url.pathname).toBe('/embed/aaaaaaaaaaa')
    expect(url.searchParams.get('start')).toBe('15')
    expect(url.searchParams.get('controls')).toBe('0')
    expect(trending().querySelector('.ch-play')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.unhover(card)
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('leaves the artwork in place when a trailer is unavailable', async () => {
    const { user } = await open()
    const host = previewHost('Trend Two (2024)')
    await user.hover(trendingCard('Trend Two (2024)'))
    await waitFor(() => expect(backend.callsTo('fetched:GET /api/movies/videos')).toHaveLength(1))
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('keeps the artwork still when the viewer prefers reduced motion', async () => {
    vi.mocked(window.matchMedia).mockImplementation((query) => ({
      matches: query === '(any-hover: hover)' || query === '(prefers-reduced-motion: reduce)',
      addEventListener() {},
      removeEventListener() {},
    }))
    const { user } = await open()
    const card = trendingCard('Trend One (2025)')
    const host = previewHost('Trend One (2025)')
    await user.hover(card)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
    expect(host.querySelector('iframe')).toBeNull()
  })

  it('stops the preview and opens movie details when the card is clicked', async () => {
    const { user } = await open()
    const card = trendingCard('Trend One (2025)')
    const host = previewHost('Trend One (2025)')
    await user.hover(card)
    await waitFor(() => expect(host.hasAttribute('data-playing')).toBe(true))
    await user.click(card)
    expect(await screen.findByRole('dialog', { name: 'Trend One' })).toBeTruthy()
    expect(host.querySelector('iframe')).toBeNull()
  })
})

describe('Watch trailer in the details panel', () => {
  async function details(user, card) {
    await user.click(trendingCard(card))
    return screen.findByRole('dialog', { name: card.replace(/ \(\d{4}\)$/, '') })
  }

  it('opens the trailer over the details; Escape closes only the trailer and focus returns', async () => {
    const { user } = await open()
    const dialog = await details(user, 'Trend One (2025)')
    const watch = within(dialog).getByRole('button', { name: 'Watch trailer' })
    await waitFor(() => expect(watch.disabled).toBe(false))

    await user.click(watch)
    expect(await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })).toBeTruthy()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(trailerDialog('Trend One — Official Trailer')).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Trend One' })).toBeTruthy()
    expect(document.activeElement).toBe(watch)
    expect(document.body.style.overflow).toBe('hidden') // the details panel still holds the page
  })

  it('shows a non-interactive tile when the movie has no trailer', async () => {
    const { user } = await open()
    const dialog = await details(user, 'Trend Two (2024)')
    expect(await within(dialog).findByText('Trailer N/A')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Watch trailer' })).toBeNull()
  })

  it('is disabled with a reason when the check fails, and the rest of the panel works', async () => {
    backend.failApi('GET /api/movies/videos', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    const dialog = await details(user, 'Trend One (2025)')
    expect(await within(dialog).findByText("Couldn't check for a trailer")).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Watch trailer' }).disabled).toBe(true)
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
  })

  it('says it is checking while the lookup runs', async () => {
    const gate = backend.hold('GET /api/movies/videos')
    const { user } = await open()
    const dialog = await details(user, 'Trend One (2025)')
    expect(await within(dialog).findByText('Checking for a trailer…')).toBeTruthy()
    gate.release()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Watch trailer' }).disabled).toBe(false))
  })

  it('keeps all four tiles next to it', async () => {
    const { user } = await open()
    const dialog = await details(user, 'Trend One (2025)')
    expect([...dialog.querySelectorAll('.gstat__label')].map((el) => el.textContent)).toEqual(['Your rank', 'Community', 'IMDb', 'Rotten Tomatoes'])
  })
})

describe('during a head-to-head comparison', () => {
  it('nothing plays: Rank it from the details starts the original flow with no player or play controls', async () => {
    const { user } = await open()
    await user.click(trendingCard('Trend One (2025)'))
    const dialog = await screen.findByRole('dialog', { name: 'Trend One' })

    await user.click(within(dialog).getByRole('button', { name: 'Rank it' }))

    expect(await screen.findByRole('heading', { name: 'How did you feel about Trend One?' })).toBeTruthy()
    expect(document.querySelector('iframe')).toBeNull()
    expect(document.querySelector('.ch-play')).toBeNull()
  })
})

describe('player notes', () => {
  it('drops the playback note once the embed has failed', async () => {
    const { user } = await open()
    await user.click(trendingCard('Trend One (2025)'))
    const details = await screen.findByRole('dialog', { name: 'Trend One' })
    const watch = within(details).getByRole('button', { name: 'Watch trailer' })
    await waitFor(() => expect(watch.disabled).toBe(false))
    await user.click(watch)
    const dialog = await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    expect(within(dialog).getByText(/Starts muted|Press play/)).toBeTruthy()
    const frame = dialog.querySelector('iframe')
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: frame.contentWindow, data: JSON.stringify({ event: 'onError', info: 100 }) }))
    })
    await within(dialog).findByRole('alert')
    expect(within(dialog).queryByText(/Starts muted|Press play/)).toBeNull()
  })
})

describe('row prefetch', () => {
  // jsdom has no IntersectionObserver: this one says every observed row is on screen.
  class OnScreen {
    constructor(callback) { this.callback = callback }
    observe(el) { queueMicrotask(() => this.callback([{ target: el, isIntersecting: true }])) }
    disconnect() {}
    unobserve() {}
  }

  it('looks up a row\'s trailers in one request when it comes into view, so hovering asks nothing', async () => {
    vi.stubGlobal('IntersectionObserver', OnScreen)
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} })
    vi.stubGlobal('YT', { Player: class {} })
    try {
      const { user } = await open()
      await waitFor(() => expect(backend.callsTo('fetched:GET /api/movies/videos').length).toBeGreaterThan(0))
      const calls = videoCalls()
      const trendingCall = calls.find((c) => new URL(c.args.url).searchParams.get('ids').split(',').includes('970001'))
      expect(new URL(trendingCall.args.url).searchParams.get('ids').split(',').sort()).toEqual(['970001', '970002', '970003'])
      const before = calls.length

      for (const card of ['Trend One (2025)', 'Trend Two (2024)', 'Trend Three (2023)']) {
        await user.hover(trendingCard(card))
        await new Promise((r) => setTimeout(r, 200))
      }
      expect(videoCalls()).toHaveLength(before)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })
})
