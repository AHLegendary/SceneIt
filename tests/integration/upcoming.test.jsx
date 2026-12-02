// Upcoming releases end to end against the FakeBackend: the Home rail (real
// api/movies/upcoming handler over a fake TMDb), bookmarks (watchlist rows),
// Popular Upcoming on the leaderboard, My List's Upcoming section and the
// details panel. The clock is fixed so "upcoming" never drifts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBackend, launch, ready, screen, useMenu, waitFor, within } from './helpers/harness.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const day = (n) => new Date(NOW + n * 86400000).toISOString().slice(0, 10)

let backend
let alice
let bob
let cara

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  bob = backend.addUser({ username: 'bob' })
  cara = backend.addUser({ username: 'cara' })
})

afterEach(() => {
  vi.useRealTimers()
})

// TMDb's upcoming list: two future movies, one released yesterday, one
// releasing today (counts as out), one without a date.
function seedTmdbUpcoming() {
  backend.addTmdbMovie({ id: 970001, title: 'Comet Song', year: 2026, release_date: day(18), upcoming: true })
  backend.addTmdbMovie({ id: 970002, title: 'Already Out', year: 2026, release_date: day(-1), upcoming: true })
  backend.addTmdbMovie({ id: 970003, title: 'Glass Harbor', year: 2027, release_date: day(45), upcoming: true })
  backend.addTmdbMovie({ id: 970004, title: 'Out Today', year: 2026, release_date: day(0), upcoming: true })
  backend.addTmdbMovie({ id: 970005, title: 'No Date Yet', year: 2027, release_date: '', upcoming: true })
}

async function open({ as = alice, hash = '#/home' } = {}) {
  const app = await launch({ backend, as, hash })
  await ready({ loggedIn: Boolean(as) })
  return app
}

const rail = () => document.querySelector('section.row-section[aria-label="Upcoming Releases"]')
const railTitles = () => [...rail().querySelectorAll('.card:not(.card--skeleton) .card__title')].map((n) => n.textContent)
const bookmark = (title, root = document.body) => within(root).getByRole('button', { name: `Bookmark ${title}` })
const savedIds = (user) => backend.watchlist.filter((w) => w.user_id === user.id).map((w) => w.movie_id).sort()

describe('Home: Upcoming Releases', () => {
  it('lists only movies that are not out yet, with their real release dates', async () => {
    seedTmdbUpcoming()
    await open({ as: null })
    await waitFor(() => expect(railTitles()).toEqual(['Comet Song', 'Glass Harbor']))
    const captions = [...rail().querySelectorAll('.card__caption')].map((n) => n.textContent)
    expect(captions).toEqual(['Dec 19, 2026', 'Jan 15, 2027'])
    expect(within(rail()).getByRole('button', { name: 'Comet Song, releases Dec 19, 2026' })).toBeTruthy()
  })

  it('puts the bookmark beside the card button, never inside it', async () => {
    seedTmdbUpcoming()
    await open()
    await waitFor(() => expect(railTitles()).toHaveLength(2))
    for (const btn of rail().querySelectorAll('.up-bm__btn')) {
      expect(btn.closest('.ch-card')).toBeNull()
      expect(btn.closest('.ch-tilt')).toBeTruthy()
    }
    expect(rail().querySelectorAll('.ch-card button')).toHaveLength(0)
  })

  it('bookmarks without opening the movie, fills the icon, and unbookmarks', async () => {
    seedTmdbUpcoming()
    const { user } = await open()
    await waitFor(() => expect(railTitles()).toHaveLength(2))

    await user.click(bookmark('Comet Song', rail()))
    expect(bookmark('Comet Song', rail()).getAttribute('aria-pressed')).toBe('true') // at once
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(savedIds(alice)).toEqual([970001]))
    expect(backend.movies.find((m) => m.tmdb_id === 970001).release_date).toBe(day(18))

    await user.click(bookmark('Comet Song', rail()))
    await waitFor(() => expect(savedIds(alice)).toEqual([]))
    expect(bookmark('Comet Song', rail()).getAttribute('aria-pressed')).toBe('false')
  })

  it('goes back and says why when saving fails', async () => {
    seedTmdbUpcoming()
    backend.failQuery('watchlist', 'insert', 'boom', { times: 1 })
    const { user } = await open()
    await waitFor(() => expect(railTitles()).toHaveLength(2))

    await user.click(bookmark('Glass Harbor', rail()))
    expect(await within(rail()).findByRole('alert')).toBeTruthy()
    expect(bookmark('Glass Harbor', rail()).getAttribute('aria-pressed')).toBe('false')
    expect(savedIds(alice)).toEqual([])
  })

  it('opens the details from the card', async () => {
    seedTmdbUpcoming()
    const { user } = await open()
    await waitFor(() => expect(railTitles()).toHaveLength(2))
    await user.click(within(rail()).getByRole('button', { name: /^Comet Song, releases/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('signed out, a bookmark asks you to log in', async () => {
    seedTmdbUpcoming()
    const { user } = await open({ as: null })
    await waitFor(() => expect(railTitles()).toHaveLength(2))
    await user.click(bookmark('Comet Song', rail()))
    await waitFor(() => expect(window.location.hash).toBe('#/login'))
  })

  it('shows a retry when TMDb fails, and a note when nothing is coming', async () => {
    backend.tmdbDown()
    await open({ as: null })
    expect((await within(rail()).findByRole('alert')).textContent).toContain("Couldn't load upcoming movies")
    backend.tmdb.down = false
    within(rail()).getByRole('button', { name: 'Try again' }).click()
    expect(await within(rail()).findByText('No upcoming releases to show right now. Check back soon.')).toBeTruthy()
  })
})

// Saved upcoming movies for the leaderboard: n movies, each saved by `savers`.
function seedSaved(list) {
  for (const { id, title, date, by } of list) {
    if (!backend.movies.some((m) => m.tmdb_id === id)) backend.addTmdbMovie({ id, title, year: Number(date.slice(0, 4)), release_date: date, saved: true })
    for (const u of by) backend.watchlist.push({ user_id: u.id, movie_id: id, added_at: new Date(NOW).toISOString() })
  }
}

async function openBoard(as = alice) {
  const app = await open({ as, hash: '#/community/leaderboard' })
  await screen.findByRole('heading', { level: 1, name: 'Movie Leaderboard' })
  await app.user.click(within(screen.getByRole('radiogroup', { name: 'Sort by' })).getByRole('radio', { name: 'Popular Upcoming' }))
  return app
}
const boardTitles = () => {
  const pod = [...document.querySelectorAll('.cm-pod')].map((li) => [Number(li.querySelector('.cm-pod__medal').textContent), li.querySelector('.cm-pod__title').textContent])
  const list = [...document.querySelectorAll('.cm-row')].map((li) => [Number(li.querySelector('.cm-row__rank').textContent), li.querySelector('.cm-row__title').textContent])
  return [...pod, ...list].sort((a, b) => a[0] - b[0]).map(([, t]) => t)
}

describe('Leaderboard: Popular Upcoming', () => {
  it('ranks by bookmarks with stable ties and hides the time and genre filters', async () => {
    seedSaved([
      { id: 960001, title: 'Two Saves Late', date: day(40), by: [alice, bob] },
      { id: 960002, title: 'Three Saves', date: day(30), by: [alice, bob, cara] },
      { id: 960003, title: 'Two Saves Early', date: day(10), by: [bob, cara] },
      { id: 960004, title: 'Released Popular', date: day(-5), by: [alice, bob, cara] },
      { id: 960005, title: 'One Save', date: day(5), by: [cara] },
    ])
    await openBoard()
    await waitFor(() => expect(boardTitles()).toEqual(['Three Saves', 'Two Saves Early', 'Two Saves Late', 'One Save']))
    expect(screen.queryByRole('radiogroup', { name: 'Time period' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Genre' })).toBeNull()
    expect(screen.getByText('The most anticipated upcoming movies on SceneIt, ranked by bookmarks.')).toBeTruthy()
    expect(document.querySelector('.cm-pod--1 .cm-pod__score').textContent).toBe('3 bookmarks')
    expect(document.querySelector('.cm-pod__date')).toBeNull()
    expect(document.querySelector('.cm-row').textContent).not.toContain('Dec 6, 2026')
    // The bookmark is a sibling of the row's button.
    const row = document.querySelector('.cm-row')
    expect(row.querySelector('.cm-row__btn .up-bm__btn')).toBeNull()
    expect(row.querySelector('.up-bm__btn')).toBeTruthy()
  })

  it('shows only the three bookmarked movies when other releases are available', async () => {
    seedTmdbUpcoming()
    seedSaved([
      { id: 960101, title: 'First Pick', date: day(10), by: [alice, bob, cara] },
      { id: 960102, title: 'Second Pick', date: day(11), by: [alice, bob] },
      { id: 960103, title: 'Third Pick', date: day(12), by: [bob] },
    ])
    await openBoard()

    await waitFor(() => expect(boardTitles()).toEqual(['First Pick', 'Second Pick', 'Third Pick']))
    expect(screen.queryByText(/^Showing /)).toBeNull()
  })

  it('shows the top 10, then 10 more at a time, up to 50', async () => {
    seedSaved(Array.from({ length: 60 }, (_, i) => ({ id: 961000 + i, title: `Bulk ${String(i).padStart(2, '0')}`, date: day(10 + i), by: [bob] })))
    const { user } = await openBoard()
    await waitFor(() => expect(boardTitles()).toHaveLength(10))
    expect(screen.queryByText(/^Showing /)).toBeNull()
    for (const n of [20, 30, 40, 50]) {
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      await waitFor(() => expect(boardTitles()).toHaveLength(n))
    }
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(boardTitles()[0]).toBe('Bulk 00') // tie on 1 save: earliest release first
  })

  it('handles fewer than three movies and none at all', async () => {
    const { user } = await openBoard()
    expect(await screen.findByText(/No upcoming movies have been bookmarked yet/)).toBeTruthy()
    seedSaved([{ id: 962001, title: 'Lonely Pick', date: day(9), by: [bob] }])
    await user.click(within(screen.getByRole('radiogroup', { name: 'Sort by' })).getByRole('radio', { name: 'Most Watched' }))
    await user.click(within(screen.getByRole('radiogroup', { name: 'Sort by' })).getByRole('radio', { name: 'Popular Upcoming' }))
    await waitFor(() => expect(boardTitles()).toEqual(['Lonely Pick']))
    expect(document.querySelectorAll('.cm-row')).toHaveLength(1)
  })

  it('shows a retry when the board fails to load', async () => {
    seedSaved([{ id: 962002, title: 'Retry Me', date: day(9), by: [bob] }])
    backend.failRpc('get_popular_upcoming', 'boom', { times: 1 })
    const { user } = await openBoard()
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load Popular Upcoming")
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(boardTitles()).toEqual(['Retry Me']))
  })

  it('counts your bookmark at once and keeps it after the reload', async () => {
    seedSaved([
      { id: 962004, title: 'Top A', date: day(5), by: [bob, cara] },
      { id: 962005, title: 'Top B', date: day(6), by: [bob, cara] },
      { id: 962006, title: 'Top C', date: day(7), by: [bob, cara] },
      { id: 962003, title: 'Count Me', date: day(9), by: [bob] },
    ])
    const { user } = await openBoard()
    await waitFor(() => expect(boardTitles()).toHaveLength(4))
    const score = () => document.querySelector('.cm-row .cm-row__score').textContent
    expect(score()).toBe('1 bookmark')
    await user.click(bookmark('Count Me'))
    expect(score()).toBe('2 bookmarks') // before the database answers
    await waitFor(() => expect(savedIds(alice)).toEqual([962003]))
    await waitFor(() => expect(backend.callsTo('rpc:get_popular_upcoming').length).toBeGreaterThan(1))
    await waitFor(() => expect(score()).toBe('2 bookmarks')) // the reloaded total
    expect(bookmark('Count Me').getAttribute('aria-pressed')).toBe('true')
  })

  it('switching back restores the existing filters', async () => {
    const { user } = await openBoard()
    await user.click(within(screen.getByRole('radiogroup', { name: 'Sort by' })).getByRole('radio', { name: 'Highest Ranked' }))
    expect(screen.getByRole('radiogroup', { name: 'Time period' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Genre' })).toBeTruthy()
    expect(screen.getByText('The highest-ranked movies on SceneIt, based on community rankings.')).toBeTruthy()
  })
})

describe('bookmark lists stay private', () => {
  it('others (and logged-out visitors) never read someone\'s upcoming bookmarks; the owner and the totals still do', async () => {
    seedSaved([
      { id: 965001, title: 'Secret Pick', date: day(12), by: [alice] },
      { id: 965002, title: 'Old Favourite', date: day(-300), by: [alice] },
    ])
    const read = async (as) => {
      const client = backend.createClient('http://x', 'anon', { auth: { persistSession: false } })
      if (as) await client.auth.signInWithPassword({ email: as.email, password: as.password })
      const { data } = await client.from('watchlist').select('movie_id').eq('user_id', alice.id)
      return data.map((r) => r.movie_id).sort()
    }
    expect(await read(null)).toEqual([965002])
    expect(await read(bob)).toEqual([965002])
    expect(await read(alice)).toEqual([965001, 965002])
    const anon = backend.createClient('http://x', 'anon', { auth: { persistSession: false } })
    expect((await anon.rpc('get_popular_upcoming', { p_limit: 50 })).data.map((r) => [r.title, r.bookmarks])).toEqual([['Secret Pick', 1]])
  })
})

describe('My List: Upcoming', () => {
  it('lists your saved upcoming movies soonest first; released ones stay on the watchlist', async () => {
    seedSaved([
      { id: 963001, title: 'Later One', date: day(60), by: [alice] },
      { id: 963002, title: 'Sooner One', date: day(3), by: [alice] },
      { id: 963003, title: 'Came Out', date: day(-2), by: [alice] },
      { id: 963004, title: 'Not Mine', date: day(4), by: [bob] },
    ])
    await open({ hash: '#/my-list' })
    const section = await screen.findByRole('region', { name: /Upcoming/ })
    await waitFor(() => expect([...section.querySelectorAll('.up-mylist__title')].map((n) => n.textContent)).toEqual(['Sooner One', 'Later One']))
    expect(within(section).getByText('Dec 4, 2026')).toBeTruthy()
    expect(savedIds(alice)).toContain(963003)
  })

  it('unbookmarking from My List removes it everywhere', async () => {
    seedSaved([{ id: 963005, title: 'Drop Me', date: day(7), by: [alice] }])
    const { user } = await open({ hash: '#/my-list' })
    const section = await screen.findByRole('region', { name: /Upcoming/ })
    await waitFor(() => expect(within(section).getByText('Drop Me')).toBeTruthy())
    await user.click(bookmark('Drop Me', section))
    await waitFor(() => expect(within(section).queryByText('Drop Me')).toBeNull())
    await waitFor(() => expect(savedIds(alice)).toEqual([]))
  })

  it('says how to add some when there are none', async () => {
    await open({ hash: '#/my-list' })
    expect(await screen.findByText(/Nothing saved yet\. Bookmark a movie under Upcoming Releases/)).toBeTruthy()
  })
})

describe('details of an unreleased movie', () => {
  it('shows the release status and no Rank action; the bookmark is the watchlist button', async () => {
    seedTmdbUpcoming()
    const { user } = await open()
    await waitFor(() => expect(railTitles()).toHaveLength(2))
    await user.click(bookmark('Comet Song', rail()))
    await waitFor(() => expect(savedIds(alice)).toEqual([970001]))
    await user.click(within(rail()).getByRole('button', { name: /^Comet Song, releases/ }))
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByText('Not out yet · Releases Dec 19, 2026')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /Rank it|Log in to rank/ })).toBeNull()
    expect(within(dialog).getByText('Rank it from Dec 19, 2026')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /On your watchlist/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('signed out: offers to log in to bookmark, not to rank', async () => {
    seedTmdbUpcoming()
    const { user } = await open({ as: null })
    await waitFor(() => expect(railTitles()).toHaveLength(2))
    await user.click(within(rail()).getByRole('button', { name: /^Glass Harbor, releases/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: /rank/i })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Log in to bookmark' }))
    await waitFor(() => expect(window.location.hash).toBe('#/login'))
  })

  it('the database refuses to rank a movie before release', async () => {
    seedSaved([{ id: 964001, title: 'Too Soon', date: day(2), by: [] }])
    const client = backend.createClient('http://x', 'anon')
    await client.auth.signInWithPassword({ email: alice.email, password: alice.password })
    const res = await client.rpc('save_ranking', { p_movie_id: 964001, p_category: 'loved', p_position: 0 })
    expect(res.error.code).toBe('23514')
  })

  it('a movie ranked before its date moved into the future can still be reranked, not ranked afresh', async () => {
    seedSaved([{ id: 964002, title: 'Postponed', date: day(-10), by: [] }])
    const client = backend.createClient('http://x', 'anon', { auth: { persistSession: false } })
    await client.auth.signInWithPassword({ email: alice.email, password: alice.password })
    expect((await client.rpc('save_ranking', { p_movie_id: 964002, p_category: 'okay', p_position: 0 })).error).toBeNull()
    backend.movies.find((m) => m.tmdb_id === 964002).release_date = day(30)
    expect((await client.rpc('save_ranking', { p_movie_id: 964002, p_category: 'loved', p_position: 0 })).error).toBeNull()
    expect(backend.rankingOf(alice, 964002).category).toBe('loved')
    await client.rpc('remove_ranking', { p_movie_id: 964002 })
    expect((await client.rpc('save_ranking', { p_movie_id: 964002, p_category: 'loved', p_position: 0 })).error.code).toBe('23514')
  })

  it('search offers no Rank button for a movie that is not out yet', async () => {
    seedTmdbUpcoming()
    const { user } = await open()
    await useMenu(user, 'Rank Movies')
    const dialog = await screen.findByRole('dialog', { name: 'Rank a movie' })
    await user.type(within(dialog).getByRole('searchbox'), 'o')
    const soon = await within(dialog).findByRole('button', { name: "Comet Song isn't out yet" })
    expect(soon.disabled).toBe(true)
    expect(soon.textContent).toBe('Coming soon')
    expect(within(dialog).getByRole('button', { name: 'Rank Already Out' }).disabled).toBe(false)
  })
})
