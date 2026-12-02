// All Time / This Month / This Week x Highest Ranked / Most Watched through
// the real page, with a fixed clock and rankings placed inside the week,
// inside the month but outside the week, older than a month and older than a
// year, plus the exact 7- and 30-day boundaries.
//
// The same fixtures run against real Postgres in
// supabase/tests/leaderboard_periods.sql; the expected scores below are worked
// out by hand from the score formula (user_movie_scores), not read back from
// the code under test.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, launch, ready, screen, waitFor, within } from './helpers/harness.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const DAY = 86400000
const ago = (ms) => new Date(NOW - ms).toISOString()

// Eight catalog movies, named for the window their rankings fall in.
const [W, M, O, Y, EA, EB, EC, ED] = MOVIES.slice(0, 8).map((m) => m.id)
const title = (id) => MOVIES.find((m) => m.id === id).title
const genresOf = (id) => MOVIES.find((m) => m.id === id).genres

// Expected { score, rankers } per movie and period. U1 loved [Y, W] okay [M];
// U2 loved [W] meh [O]; U3 loved [O, M, W]; U4 loved [EA] okay [EB] meh [EC];
// U5 loved [ED].
const EXPECTED = {
  all: { [Y]: [10.0, 1], [EA]: [8.0, 1], [ED]: [8.0, 1], [W]: [6.7, 3], [M]: [6.5, 2], [O]: [6.0, 2], [EB]: [5.0, 1], [EC]: [2.0, 1] },
  monthly: { [EA]: [8.0, 1], [W]: [6.7, 3], [M]: [6.5, 2], [EB]: [5.0, 1], [EC]: [2.0, 1] },
  weekly: { [EA]: [8.0, 1], [W]: [6.7, 3] },
}

// Order a board the way the database does: watched = rankers first; then
// score, rankers, title.
function expectedBoard(period, category, genre = null) {
  return Object.entries(EXPECTED[period])
    .filter(([id]) => !genre || genresOf(id).includes(genre))
    .map(([id, [score, rankers]]) => ({ id, title: title(id), score, rankers }))
    .sort((a, b) => (category === 'watched' ? b.rankers - a.rankers : 0) || b.score - a.score || b.rankers - a.rankers || a.title.localeCompare(b.title))
}

let backend

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  backend = new FakeBackend()
  const [u1, u2, u3, u4, u5] = ['u_one', 'u_two', 'u_three', 'u_four', 'u_five'].map((username) => backend.addUser({ username }))
  backend.seedList(u1, [
    { movie: Y, createdAt: ago(400 * DAY) },
    { movie: W, createdAt: ago(2 * DAY) },
    { movie: M, category: 'okay', createdAt: ago(10 * DAY) },
  ])
  backend.seedList(u2, [
    { movie: W, createdAt: ago(1 * DAY) },
    { movie: O, category: 'meh', createdAt: ago(60 * DAY) },
  ])
  backend.seedList(u3, [
    { movie: O, createdAt: ago(45 * DAY) },
    { movie: M, createdAt: ago(20 * DAY) },
    { movie: W, createdAt: ago(3 * DAY) },
  ])
  backend.seedList(u4, [
    { movie: EA, createdAt: ago(7 * DAY) }, // exactly a week: in the week
    { movie: EB, category: 'okay', createdAt: ago(7 * DAY + 1000) }, // a second too old for the week
    { movie: EC, category: 'meh', createdAt: ago(30 * DAY) }, // exactly 30 days: in the month
  ])
  backend.seedList(u5, [{ movie: ED, createdAt: ago(30 * DAY + 1000) }]) // a second too old for the month
})

afterEach(() => {
  vi.useRealTimers()
})

async function open(hash = '#/community/leaderboard') {
  const app = await launch({ backend, hash })
  await ready({ loggedIn: false })
  await screen.findByRole('heading', { level: 1, name: 'Movie Leaderboard' })
  return app
}

// What the page shows, in rank order: rank, title, value, podium or list.
function shown() {
  const podium = [...document.querySelectorAll('.cm-pod')].map((li) => ({
    rank: Number(li.querySelector('.cm-pod__medal').textContent),
    title: li.querySelector('.cm-pod__title').textContent,
    value: li.querySelector('.cm-pod__score').firstChild.textContent,
    where: 'podium',
  }))
  const list = [...document.querySelectorAll('.cm-row')].map((li) => ({
    rank: Number(li.querySelector('.cm-row__rank').textContent),
    title: li.querySelector('.cm-row__title').textContent,
    value: li.querySelector('.cm-row__score').firstChild.textContent,
    where: 'list',
  }))
  return [...podium, ...list].sort((a, b) => a.rank - b.rank)
}
const radio = (group, name) => within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name })
const genreBox = () => screen.getByRole('combobox', { name: 'Genre' })
const calls = () => backend.callsTo('rpc:get_leaderboard').map((c) => c.args)

function asShown(board, category) {
  return board.map((m, i) => ({
    rank: i + 1,
    title: m.title,
    value: category === 'watched' ? String(m.rankers) : m.score.toFixed(1),
    where: i < 3 ? 'podium' : 'list',
  }))
}

const PERIODS = [['all', 'All Time'], ['monthly', 'This Month'], ['weekly', 'This Week']]
const CATEGORIES = [['highest', 'Highest Ranked'], ['watched', 'Most Watched']]

describe('every period x metric (fixed clock)', () => {
  it.each(CATEGORIES.flatMap(([c, cl]) => PERIODS.map(([p, pl]) => [cl, pl, c, p])))('%s, %s', async (catLabel, periodLabel, category, period) => {
    const { user } = await open()
    await user.click(radio('Sort by', catLabel))
    await user.click(radio('Time period', periodLabel))

    const want = asShown(expectedBoard(period, category), category)
    await waitFor(() => expect(shown()).toEqual(want))
    expect(calls().at(-1)).toEqual({ p_period: period, p_category: category, p_limit: 100, p_genre: null })
  })

  it('keeps the 400-day-old and 60-day-old rankings in All Time only', async () => {
    const { user } = await open()
    await waitFor(() => expect(shown()).toHaveLength(8))
    expect(shown().map((m) => m.title)).toEqual(expect.arrayContaining([title(Y), title(O), title(ED)]))

    await user.click(radio('Time period', 'This Month'))
    await waitFor(() => expect(shown()).toHaveLength(5))
    expect(shown().map((m) => m.title)).not.toEqual(expect.arrayContaining([title(Y)]))
    expect(shown().map((m) => m.title)).not.toContain(title(O))
    expect(shown().map((m) => m.title)).not.toContain(title(ED))

    await user.click(radio('Time period', 'This Week'))
    await waitFor(() => expect(shown().map((m) => m.title)).toEqual([title(EA), title(W)]))
  })

  it('breaks a tie on score and rankers by title, with distinct ranks', async () => {
    await open()
    await waitFor(() => expect(shown()).toHaveLength(8))
    const tied = shown().filter((m) => m.value === '8.0')
    expect(tied.map((m) => m.title)).toEqual([title(EA), title(ED)].sort((a, b) => a.localeCompare(b)))
    expect(tied.map((m) => m.rank)).toEqual([2, 3])
  })

  it('never lists a movie twice (podium and list)', async () => {
    await open()
    await waitFor(() => expect(shown()).toHaveLength(8))
    const names = shown().map((m) => m.title)
    expect(new Set(names).size).toBe(names.length)
    expect(shown().map((m) => m.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe('genres in every period', () => {
  const genre = genresOf(W)[0]
  it.each(PERIODS)('%s ranks within the genre', async (period, label) => {
    const { user } = await open()
    await user.click(radio('Time period', label))
    await waitFor(() => expect(within(genreBox()).queryByRole('option', { name: genre })).toBeTruthy())
    await user.selectOptions(genreBox(), genre)
    const want = asShown(expectedBoard(period, 'highest', genre), 'highest')
    await waitFor(() => expect(shown()).toEqual(want))
    expect(calls().at(-1)).toMatchObject({ p_period: period, p_genre: genre })
  })

  it('All Genres sends no genre restriction', async () => {
    const { user } = await open()
    await waitFor(() => expect(shown()).toHaveLength(8))
    await user.selectOptions(genreBox(), genre)
    await waitFor(() => expect(calls().at(-1).p_genre).toBe(genre))
    await user.selectOptions(genreBox(), '')
    await waitFor(() => expect(shown()).toHaveLength(8))
    expect(calls().at(-1).p_genre).toBeNull()
  })
})

describe('result sizes', () => {
  it.each([
    [0, []],
    [1, [W]],
    [2, [W, M]],
    [3, [W, M, O]],
    [4, [W, M, O, Y]],
  ])('%i movie(s): podium holds up to three, the rest are listed', async (n, ids) => {
    backend = new FakeBackend()
    const u = backend.addUser({ username: 'solo' })
    backend.seedList(u, ids.map((movie) => ({ movie, createdAt: ago(500 * DAY) })))
    await open()
    if (n === 0) {
      expect(await screen.findByText("No one's ranked anything yet. Rank a few movies to get it started.")).toBeTruthy()
      return
    }
    await waitFor(() => expect(shown()).toHaveLength(n))
    expect(document.querySelectorAll('.cm-pod')).toHaveLength(Math.min(n, 3))
    expect(document.querySelectorAll('.cm-row')).toHaveLength(Math.max(n - 3, 0))
  })
})

describe('failures and switching', () => {
  it('a failed All Time request shows a retry, not "No one\'s ranked anything"', async () => {
    backend.failRpc('get_leaderboard', { message: 'Could not find the function public.get_leaderboard(p_category, p_genre, p_limit, p_period)', code: 'PGRST202' }, { times: 2 })
    const { user } = await open()

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load the leaderboard")
    expect(screen.queryByText(/No one's ranked anything/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(shown()).toHaveLength(8))
  })

  it('the database rejects an unknown period instead of answering with an empty board', async () => {
    const client = backend.createClient('http://x', 'anon')
    const bad = await client.rpc('get_leaderboard', { p_period: 'yearly', p_category: 'highest', p_limit: 10, p_genre: null })
    expect(bad.data).toBeNull()
    expect(bad.error.code).toBe('22023')
    const badCategory = await client.rpc('get_leaderboard', { p_period: 'all', p_category: 'upcoming', p_limit: 10, p_genre: null })
    expect(badCategory.error.code).toBe('22023')
  })

  it('a slow answer for an earlier choice never replaces the current board', async () => {
    const { user } = await open()
    await waitFor(() => expect(shown()).toHaveLength(8))

    const gate = backend.hold('rpc:get_leaderboard') // the This Month answer is slow
    await user.click(radio('Time period', 'This Month'))
    await user.click(radio('Sort by', 'Most Watched'))
    await user.click(radio('Time period', 'This Week'))

    const want = asShown(expectedBoard('weekly', 'watched'), 'watched')
    await waitFor(() => expect(shown()).toEqual(want))
    // The month board arrives last; it must not replace the week board.
    gate.release()
    await new Promise((r) => setTimeout(r, 50))
    expect(shown()).toEqual(want)
    expect(radio('Time period', 'This Week').getAttribute('aria-checked')).toBe('true')
  })

  it('shows the same board after a reload', async () => {
    const first = await open()
    await waitFor(() => expect(shown()).toHaveLength(8))
    const before = shown()
    first.view.unmount()
    await open()
    await waitFor(() => expect(shown()).toEqual(before))
  })

  it('logged-in visitors see the same board as logged-out ones', async () => {
    const viewer = backend.addUser({ username: 'viewer' })
    const app = await launch({ backend, as: viewer, hash: '#/community/leaderboard' })
    await ready({ loggedIn: true })
    await waitFor(() => expect(shown()).toEqual(asShown(expectedBoard('all', 'highest'), 'highest')))
    app.view.unmount()
  })
})
