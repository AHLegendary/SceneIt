import { beforeEach, describe, expect, it } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, launch, ready, screen, skipReview, useMenu, waitFor, within } from './helpers/harness.js'

const [A, B, C, D, E] = MOVIES.slice(0, 5).map((m) => m.id)
const movie = (id) => MOVIES.find((m) => m.id === id)
const title = (id) => movie(id).title

const LEADERBOARD_ERROR = "Couldn't load the leaderboard. Check your connection and try again."

let backend
let alice
let bob
let cara
let dave

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  bob = backend.addUser({ username: 'bob' })
  cara = backend.addUser({ username: 'cara' })
  dave = backend.addUser({ username: 'dave' })
})

async function open({ as = null, hash = '#/leaderboard' } = {}) {
  const app = await launch({ backend, as, hash })
  await ready({ loggedIn: Boolean(as) })
  await screen.findByRole('heading', { level: 1, name: 'Movie Leaderboard' })
  return app
}

// The board as shown, in rank order: the podium (top three) and the list below.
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
const titles = () => shown().map((m) => m.title)
const values = () => shown().map((m) => m.value)
const podium = () => screen.queryByRole('list', { name: 'Top three' })
const radio = (group, name) => within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name })
const genreBox = () => screen.getByRole('combobox', { name: 'Genre' })
const searchBox = () => screen.getByRole('searchbox', { name: 'Search this leaderboard for a movie' })
const lastCall = () => backend.callsTo('rpc:get_leaderboard').at(-1).args

describe('the leaderboard', () => {
  it('is open to logged-out visitors and explains what it shows', async () => {
    backend.seedList(bob, [A])
    await open()

    expect(screen.getByText('The highest-ranked movies on SceneIt, based on community rankings.')).toBeTruthy()
    await waitFor(() => expect(titles()).toEqual([title(A)]))
  })

  it('offers a sort order and a time period, starting on Highest Ranked and All Time', async () => {
    await open()
    const sorts = within(screen.getByRole('radiogroup', { name: 'Sort by' })).getAllByRole('radio')
    const periods = within(screen.getByRole('radiogroup', { name: 'Time period' })).getAllByRole('radio')

    expect(sorts.map((r) => r.textContent)).toEqual(['Highest Ranked', 'Most Watched', 'Popular Upcoming'])
    expect(periods.map((r) => r.textContent)).toEqual(['All Time', 'This Month', 'This Week'])
    expect(sorts[0].getAttribute('aria-checked')).toBe('true')
    expect(periods[0].getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(lastCall()).toMatchObject({ p_period: 'all', p_category: 'highest', p_limit: 100 }))
  })

  it('has no year or minimum-rankings filters, bookmarks or menus', async () => {
    backend.seedList(bob, [A, B, C, D])
    await open()
    await waitFor(() => expect(titles()).toHaveLength(4))
    expect(screen.queryByRole('combobox', { name: /year/i })).toBeNull()
    expect(screen.queryByText(/minimum/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /bookmark|watchlist|more options|options/i })).toBeNull()
  })

  it('shows a loading message, then the board', async () => {
    backend.seedList(bob, [A])
    const gate = backend.hold('rpc:get_leaderboard')
    await launch({ backend, hash: '#/leaderboard' })

    expect(await screen.findByText('Loading the leaderboard…')).toBeTruthy()
    gate.release()
    await waitFor(() => expect(titles()).toEqual([title(A)]))
    expect(screen.queryByText('Loading the leaderboard…')).toBeNull()
  })

  it('says when nobody has ranked anything, for all time, the month and the week', async () => {
    const { user } = await open()

    expect(await screen.findByText("No one's ranked anything yet. Rank a few movies to get it started.")).toBeTruthy()
    await user.click(radio('Time period', 'This Month'))
    expect(await screen.findByText("No one's ranked anything this month yet. Rank a few movies to get it started.")).toBeTruthy()
    await user.click(radio('Time period', 'This Week'))
    expect(await screen.findByText("No one's ranked anything this week yet. Rank a few movies to get it started.")).toBeTruthy()
  })

  it('shows an error with a retry when it can\'t load', async () => {
    backend.seedList(bob, [A])
    backend.failRpc('get_leaderboard', 'boom', { times: 1 })
    const { user } = await open()

    expect((await screen.findByRole('alert')).textContent).toContain(LEADERBOARD_ERROR)
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(titles()).toEqual([title(A)]))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('scores and order', () => {
  it('averages everyone\'s score for a movie and sorts the best first', async () => {
    backend.seedList(bob, [A, B]) // A 10.0, B 6.0
    backend.seedList(cara, [A]) // A 8.0
    await open()

    await waitFor(() => expect(titles()).toEqual([title(A), title(B)]))
    expect(values()).toEqual(['9.0', '6.0'])
  })

  it('puts the top three on the podium and numbers the list from 4', async () => {
    backend.seedList(bob, [A, B, C, D, E])
    await open()
    await waitFor(() => expect(titles()).toHaveLength(5))
    expect(shown().map((m) => `${m.rank}:${m.where}`)).toEqual(['1:podium', '2:podium', '3:podium', '4:list', '5:list'])
  })

  it('shows genres and the runtime under each listed title', async () => {
    backend.seedList(bob, [A, B, C, D])
    await open()
    await waitFor(() => expect(document.querySelectorAll('.cm-row')).toHaveLength(1))
    const m = movie(D)
    const h = Math.floor(m.runtime / 60)
    const runtime = `${h}h ${String(m.runtime % 60).padStart(2, '0')}m`
    expect(document.querySelector('.cm-row__meta').textContent).toBe([m.genres.slice(0, 2).join(' · '), runtime].join(' · '))
  })

  it('shows ten at first, then more with Show more', async () => {
    backend.seedList(bob, MOVIES.slice(0, 18).map((m) => m.id))
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(13)) // 3 on the podium + 10
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(titles()).toHaveLength(18))
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('sorts by number of rankers under "Most Watched", and shows rankers instead of a score', async () => {
    backend.seedList(bob, [A, B, C])
    backend.seedList(cara, [B, C])
    backend.seedList(dave, [C])
    const { user } = await open()
    await waitFor(() => expect(titles()).toEqual([title(A), title(B), title(C)]))

    await user.click(radio('Sort by', 'Most Watched'))

    await waitFor(() => expect(titles()).toEqual([title(C), title(B), title(A)]))
    expect(values()).toEqual(['3', '2', '1'])
    expect(document.querySelector('.cm-pod--1 .cm-pod__score').textContent).toBe('3 rankers')
  })

  it('includes movies outside the built-in catalog, with the title from the database', async () => {
    backend.addTmdbMovie({ id: 950001, title: 'Okapi Express', year: 2020, saved: true })
    backend.seedList(bob, [950001])
    await open()

    await waitFor(() => expect(titles()).toEqual(['Okapi Express']))
  })
})

describe('all time, this month and this week', () => {
  beforeEach(() => {
    backend.seedList(bob, [
      { movie: A, createdAt: backend.daysAgo(2) },
      { movie: B, createdAt: backend.daysAgo(15) },
      { movie: C, createdAt: backend.daysAgo(60) },
    ])
  })

  it('counts a movie in the window where it was first ranked', async () => {
    const { user } = await open()
    await waitFor(() => expect(titles().sort()).toEqual([title(A), title(B), title(C)].sort()))

    await user.click(radio('Time period', 'This Month'))
    await waitFor(() => expect(titles().sort()).toEqual([title(A), title(B)].sort()))

    await user.click(radio('Time period', 'This Week'))
    await waitFor(() => expect(titles()).toEqual([title(A)]))
  })

  it('shows "Loading" after a change, not the previous board', async () => {
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(3))
    const gate = backend.hold('rpc:get_leaderboard')

    await user.click(radio('Time period', 'This Month'))

    expect(await screen.findByText('Loading the leaderboard…')).toBeTruthy()
    expect(titles()).toEqual([])
    gate.release()
    await waitFor(() => expect(titles()).toHaveLength(2))
  })

  it('asks the database for the period and sort you picked', async () => {
    const { user } = await open()
    await user.click(radio('Time period', 'This Month'))
    await user.click(radio('Sort by', 'Most Watched'))

    await waitFor(() => expect(lastCall()).toMatchObject({ p_period: 'monthly', p_category: 'watched' }))
  })
})

describe('genres', () => {
  it('lists the genres on the board and ranks within the one you pick', async () => {
    // A Sci-Fi/Adventure and D, E... use whatever genres the catalog gives.
    backend.seedList(bob, [A, B, C, D, E])
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(5))
    const genre = movie(B).genres[0]
    const inGenre = [A, B, C, D, E].filter((id) => movie(id).genres.includes(genre)).map(title)

    expect(within(genreBox()).getAllByRole('option')[0].textContent).toBe('All Genres')
    expect(within(genreBox()).getByRole('option', { name: genre })).toBeTruthy()
    await user.selectOptions(genreBox(), genre)

    await waitFor(() => expect(titles()).toEqual(inGenre))
    expect(lastCall()).toMatchObject({ p_genre: genre })
    expect(shown()[0].rank).toBe(1)

    await user.selectOptions(genreBox(), '')
    await waitFor(() => expect(titles()).toHaveLength(5))
  })
})

describe('searching the board', () => {
  beforeEach(() => backend.seedList(bob, MOVIES.slice(0, 12).map((m) => m.id)))

  it('finds a movie and keeps its real rank', async () => {
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(12))
    const ninth = shown()[8]

    await user.type(searchBox(), ninth.title.toUpperCase())

    await waitFor(() => expect(shown().map((m) => `${m.rank} ${m.title}`)).toEqual([`9 ${ninth.title}`]))
    expect(podium()).toBeNull()
    expect(screen.getByText('1 match in the top 12')).toBeTruthy()
  })

  it('says when nothing matches, and Clear brings the podium back', async () => {
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(12))

    await user.type(searchBox(), 'zzzz')
    expect(await screen.findByText('No movie on this leaderboard matches “zzzz”.')).toBeTruthy()

    await user.click(screen.getByText('Clear search'))
    expect(await screen.findByRole('list', { name: 'Top three' })).toBeTruthy()
    expect(searchBox().value).toBe('')
    expect(titles()).toHaveLength(12)
  })

  it('keeps the filters while searching', async () => {
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(12))
    await user.click(radio('Sort by', 'Most Watched'))
    await user.type(searchBox(), title(A).slice(0, 4))
    expect(radio('Sort by', 'Most Watched').getAttribute('aria-checked')).toBe('true')
    expect(lastCall()).toMatchObject({ p_category: 'watched' })
  })
})

describe('the podium', () => {
  it('stands 2nd left, 1st in the middle with the crown and laurels, 3rd right', async () => {
    backend.seedList(bob, [A, B, C, D])
    await open()

    const spots = await within(await screen.findByRole('list', { name: 'Top three' })).findAllByRole('listitem')
    expect(spots.map((li) => li.querySelector('.cm-pod__title').textContent)).toEqual([title(B), title(A), title(C)])
    expect(spots.map((li) => li.querySelector('.cm-pod__medal').textContent)).toEqual(['2', '1', '3'])
    expect(spots[1].querySelector('.cm-pod__score').textContent).toBe('10.0')
    expect(spots[1].querySelector('.cm-pod__crown')).toBeTruthy()
    expect(spots[1].querySelectorAll('.cm-pod__laurel')).toHaveLength(2)
    expect(spots[0].querySelector('.cm-pod__crown')).toBeNull()
    expect(spots[2].querySelector('.cm-pod__crown')).toBeNull()
  })

  it('leaves out empty places when fewer than three movies are ranked', async () => {
    backend.seedList(bob, [A, B])
    await open()
    const spots = await within(await screen.findByRole('list', { name: 'Top three' })).findAllByRole('listitem')
    expect(spots.map((li) => li.querySelector('.cm-pod__medal').textContent)).toEqual(['2', '1'])
    expect(document.querySelectorAll('.cm-row')).toHaveLength(0)
  })
})

describe('opening a movie', () => {
  it.each([
    ['a list row', async (user) => user.click(document.querySelector('.cm-row__btn'))],
    ['the podium', async (user) => user.click(within(screen.getByRole('list', { name: 'Top three' })).getAllByRole('button')[1])],
  ])('opens the details from %s', async (_name, click) => {
    backend.seedList(bob, [A, B, C, D])
    const { user } = await open()
    await waitFor(() => expect(titles()).toHaveLength(4))

    await click(user)

    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})

describe('when you rank something', () => {
  it('shows your own ranking straight away', async () => {
    backend.tmdbKnows(A)
    const { user } = await open({ as: alice })
    expect(await screen.findByText("No one's ranked anything yet. Rank a few movies to get it started.")).toBeTruthy()

    await useMenu(user, 'Rank Movies')
    const dialog = await screen.findByRole('dialog', { name: 'Rank a movie' })
    await user.type(within(dialog).getByRole('searchbox'), title(A))
    await user.click(await within(dialog).findByRole('button', { name: `Rank ${title(A)}` }))
    await user.click(await screen.findByRole('button', { name: /^Loved it/ }))
    await skipReview(user)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rank another' }).disabled).toBe(false))

    await waitFor(() => expect(titles()).toEqual([title(A)]))
    expect(values()).toEqual(['8.0'])
  })
})
