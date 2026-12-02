import { beforeEach, describe, expect, it, vi } from 'vitest'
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
const playButton = (title) => within(trending()).queryByRole('button', { name: `Play trailer: ${title}` })
const videoCalls = () => backend.callsTo('fetch:GET /api/movies/videos')
const trailerDialog = (name) => screen.queryByRole('dialog', { name })

async function revealPlay(user, card, title) {
  await user.hover(trendingCard(card))
  await waitFor(() => expect(playButton(title)).toBeTruthy())
  return playButton(title)
}

describe('on a Home card', () => {
  it('shows no play control until the card is hovered, and none for a movie without a trailer', async () => {
    const { user } = await open()
    expect(trending().querySelector('.ch-play')).toBeNull()
    expect(videoCalls()).toHaveLength(0) // nothing is looked up until there's intent

    await revealPlay(user, 'Trend One (2025)', 'Trend One')

    await user.hover(trendingCard('Trend Two (2024)'))
    await waitFor(() => expect(backend.callsTo('fetched:GET /api/movies/videos').length).toBeGreaterThanOrEqual(2))
    await act(async () => {})
    expect(playButton('Trend Two')).toBeNull()
  })

  it('puts the play control beside the card button, never inside it', async () => {
    const { user } = await open()
    const play = await revealPlay(user, 'Trend One (2025)', 'Trend One')
    const card = trendingCard('Trend One (2025)')
    expect(card.contains(play)).toBe(false)
    expect(card.querySelector('button, a, iframe')).toBeNull()
    expect(play.parentElement).toBe(card.parentElement)
  })

  it('opens the trailer in place: official embed, title, muted note, no details, no navigation', async () => {
    const { user } = await open()
    const hash = window.location.hash
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))

    const dialog = await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    const frame = dialog.querySelector('iframe')
    const src = new URL(frame.src)
    expect(src.origin).toBe('https://www.youtube-nocookie.com')
    expect(src.pathname).toBe('/embed/aaaaaaaaaaa')
    expect(frame.getAttribute('title')).toBe('Trend One trailer (YouTube)')
    expect(within(dialog).getByRole('link', { name: /Watch on YouTube/ }).getAttribute('href')).toBe('https://www.youtube.com/watch?v=aaaaaaaaaaa')
    expect(screen.queryByRole('dialog', { name: 'Trend One' })).toBeNull()
    expect(window.location.hash).toBe(hash)
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Close trailer' }))
  })

  it('offers a teaser when there is no official trailer', async () => {
    const { user } = await open()
    await user.click(await revealPlay(user, 'Trend Three (2023)', 'Trend Three'))
    const dialog = await screen.findByRole('dialog', { name: 'Trend Three — Teaser' })
    expect(dialog.querySelector('iframe').src).toContain('/embed/ccccccccccc')
  })

  it('still opens the details from the card body', async () => {
    const { user } = await open()
    await revealPlay(user, 'Trend One (2025)', 'Trend One')
    await user.click(trendingCard('Trend One (2025)'))
    expect(await screen.findByRole('dialog', { name: 'Trend One' })).toBeTruthy()
    expect(document.querySelector('iframe')).toBeNull()
  })

  it.each([
    ['Escape', async (user) => user.keyboard('{Escape}')],
    ['the close button', async (user, dialog) => user.click(within(dialog).getByRole('button', { name: 'Close trailer' }))],
    ['the backdrop', async (user, dialog) => user.click(dialog.parentElement)],
  ])('closes with %s: the player is removed and focus goes back to the play button', async (_name, close) => {
    const { user } = await open()
    const play = await revealPlay(user, 'Trend One (2025)', 'Trend One')
    await user.click(play)
    const dialog = await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    expect(document.body.style.overflow).toBe('hidden')

    await close(user, dialog)

    await waitFor(() => expect(trailerDialog('Trend One — Official Trailer')).toBeNull())
    expect(document.querySelector('iframe')).toBeNull()
    expect(document.activeElement).toBe(playButton('Trend One'))
    expect(document.body.style.overflow).toBe('')
  })

  it('plays one trailer at a time', async () => {
    const { user } = await open()
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))
    await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    await user.keyboard('{Escape}')
    await user.click(await revealPlay(user, 'Trend Three (2023)', 'Trend Three'))
    await screen.findByRole('dialog', { name: 'Trend Three — Teaser' })
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
    expect(trailerDialog('Trend One — Official Trailer')).toBeNull()
  })

  it('works from the keyboard: focusing the card reveals play, Enter opens it', async () => {
    const { user } = await open()
    trendingCard('Trend One (2025)').focus()
    await waitFor(() => expect(playButton('Trend One')).toBeTruthy())
    await user.tab()
    expect(document.activeElement).toBe(playButton('Trend One'))
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })).toBeTruthy()
  })

  it('keeps Tab inside the player', async () => {
    const { user } = await open()
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))
    const dialog = await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    for (let i = 0; i < 4; i++) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  })

  it('only looks up the card the pointer stays on when it sweeps across a row', async () => {
    const { user } = await open()
    await user.hover(trendingCard('Trend One (2025)'))
    await user.hover(trendingCard('Trend Two (2024)'))
    await user.hover(trendingCard('Trend Three (2023)'))
    await waitFor(() => expect(playButton('Trend Three')).toBeTruthy())
    expect(videoCalls()).toHaveLength(1)
    expect(new URL(videoCalls()[0].args.url).searchParams.get('ids')).toBe('970003')
  })

  it('remembers answers, so hovering again asks nothing', async () => {
    const { user } = await open()
    await revealPlay(user, 'Trend One (2025)', 'Trend One')
    await revealPlay(user, 'Trend Three (2023)', 'Trend Three')
    const before = videoCalls().length

    await user.hover(trendingCard('Trend One (2025)'))
    await user.hover(trendingCard('Trend Three (2023)'))
    await new Promise((r) => setTimeout(r, 300))
    expect(videoCalls()).toHaveLength(before)
    expect(playButton('Trend One')).toBeTruthy()
  })

  it('shows no play control when the lookup fails, and tries again on the next hover', async () => {
    backend.failApi('GET /api/movies/videos', { status: 502, body: { error: 'down' } }, { times: 1 })
    const { user } = await open()
    await user.hover(trendingCard('Trend One (2025)'))
    await waitFor(() => expect(backend.callsTo('fetched:GET /api/movies/videos')).toHaveLength(1))
    await act(async () => {})
    expect(playButton('Trend One')).toBeNull()

    await user.unhover(trendingCard('Trend One (2025)'))
    await revealPlay(user, 'Trend One (2025)', 'Trend One')
  })

  it('works for signed-out visitors', async () => {
    const { user } = await open({ as: null })
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))
    expect(await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })).toBeTruthy()
  })

  it('offers YouTube when the embed refuses to play', async () => {
    const { user } = await open()
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))
    const dialog = await screen.findByRole('dialog', { name: 'Trend One — Official Trailer' })
    const frame = dialog.querySelector('iframe')

    // Messages from other origins or windows are ignored.
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.example', source: frame.contentWindow, data: JSON.stringify({ event: 'onError', info: 150 }) }))
    })
    expect(dialog.querySelector('iframe')).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: frame.contentWindow, data: JSON.stringify({ event: 'onError', info: 150 }) }))
    })
    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toContain("doesn't allow it to play here")
    expect(within(alert).getByRole('link', { name: 'Watch on YouTube' }).getAttribute('href')).toBe('https://www.youtube.com/watch?v=aaaaaaaaaaa')
    expect(dialog.querySelector('iframe')).toBeNull()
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

  it('is disabled with a reason when the movie has no trailer', async () => {
    const { user } = await open()
    const dialog = await details(user, 'Trend Two (2024)')
    await within(dialog).findByText('No official trailer available')
    const watch = within(dialog).getByRole('button', { name: 'Watch trailer' })
    expect(watch.disabled).toBe(true)
    expect(document.getElementById(watch.getAttribute('aria-describedby')).textContent).toBe('No official trailer available')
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
    await revealPlay(user, 'Trend One (2025)', 'Trend One')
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
    await user.click(await revealPlay(user, 'Trend One (2025)', 'Trend One'))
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
      expect(playButton('Trend One')).toBeTruthy()
      expect(playButton('Trend Two')).toBeNull()
      expect(playButton('Trend Three')).toBeTruthy()
      expect(videoCalls()).toHaveLength(before)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
