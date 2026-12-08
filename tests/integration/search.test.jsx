import { beforeEach, describe, expect, it } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, goTo, launch, ready, relaunch, screen, skipReview, useMenu as openMenuItem, waitFor, within } from './helpers/harness.js'

const LIVE_ERROR = "Live search isn't working right now, so these are only SceneIt's built-in movies."
const byId = (id) => MOVIES.find((m) => m.id === id)
const title = (id) => byId(id).title

let backend
let alice

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  // Two movies only TMDb knows about, plus a few catalog ones for live search to find.
  backend.addTmdbMovie({ id: 920001, title: 'Zebra Crossing', year: 2021, genres: ['Drama', 'Mystery'] })
  backend.addTmdbMovie({ id: 920002, title: 'Zebra Nights', year: 2019, genres: ['Horror'] })
})

async function open({ as = alice, hash = '#/home' } = {}) {
  const app = await launch({ backend, as, hash })
  await ready({ loggedIn: Boolean(as) })
  return app
}
const bar = () => within(screen.getByRole('search'))
const box = () => bar().getByRole('combobox', { name: 'Search movies' })
const options = () => within(screen.getByRole('listbox', { name: 'Search results' })).queryAllByRole('option')
const optionTitles = () => options().map((o) => o.querySelector('.sbar__title').textContent)

describe('header search', () => {
  it('stays closed until you type, then shows genre chips and results', async () => {
    const { user } = await open()
    await user.click(box())
    expect(screen.queryByRole('listbox')).toBeNull()

    await user.type(box(), 'zebra')

    expect(await screen.findByRole('group', { name: 'Filter by genre' })).toBeTruthy()
    await waitFor(() => expect(optionTitles()).toEqual(['Zebra Crossing', 'Zebra Nights']))
    expect(box().getAttribute('aria-expanded')).toBe('true')
  })

  it('shows "Searching…" while the live search is on its way', async () => {
    const gate = backend.hold('GET /api/movies/search')
    const { user } = await open()
    await user.type(box(), 'zebra')

    expect(await screen.findByText('Searching…')).toBeTruthy()
    gate.release()
    await waitFor(() => expect(optionTitles()).toHaveLength(2))
  })

  it('shows the year and genres under each result', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra crossing')

    await waitFor(() => expect(options()).toHaveLength(1))
    expect(options()[0].querySelector('.sbar__meta').textContent).toBe('2021 · Drama, Mystery')
  })

  it('waits for you to stop typing and sends one request', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    expect(backend.callsTo('fetch:GET /api/movies/search')).toHaveLength(1)
    expect(new URL(backend.callsTo('fetch:GET /api/movies/search')[0].args.url).searchParams.get('q')).toBe('zebra')
  })

  it('shows at most seven results', async () => {
    for (let i = 0; i < 9; i++) backend.addTmdbMovie({ id: 930000 + i, title: `Crowd ${i}`, year: 2000 + i })
    const { user } = await open()
    await user.type(box(), 'crowd')
    await waitFor(() => expect(options()).toHaveLength(7))
  })

  it('opens a movie\'s details when you click a result, and closes the list', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra crossing')
    await waitFor(() => expect(options()).toHaveLength(1))

    await user.click(options()[0])

    expect(await screen.findByRole('dialog', { name: 'Zebra Crossing' })).toBeTruthy()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('moves through results with the arrow keys and opens the highlighted one with Enter', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(options()[1].getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{ArrowUp}')
    expect(options()[0].getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{ArrowDown}{Enter}')

    expect(await screen.findByRole('dialog', { name: 'Zebra Nights' })).toBeTruthy()
  })

  it('opens the first result when you just press Enter', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.keyboard('{Enter}')

    expect(await screen.findByRole('dialog', { name: 'Zebra Crossing' })).toBeTruthy()
  })

  it('closes with Escape and when you click elsewhere', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())

    await user.click(box())
    await waitFor(() => expect(options()).toHaveLength(2))
    await user.pointer({ keys: '[MouseLeft]', target: document.body })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('says nothing matched', async () => {
    const { user } = await open()
    await user.type(box(), 'qqqzzz')
    expect(await screen.findByText('No movies match “qqqzzz”.')).toBeTruthy()
  })

  it('clears the text and the results with the clear button', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Clear search' }))

    expect(box().value).toBe('')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })

  it('works when you are logged out', async () => {
    const { user } = await open({ as: null })
    await user.type(box(), 'zebra crossing')
    await waitFor(() => expect(options()).toHaveLength(1))
    await user.click(options()[0])
    expect(await screen.findByRole('dialog', { name: 'Zebra Crossing' })).toBeTruthy()
  })
})

describe('header search genres', () => {
  it('lists the twelve genres', async () => {
    const { user } = await open()
    await user.type(box(), 'a')
    const chips = within(await screen.findByRole('group', { name: 'Filter by genre' })).getAllByRole('button')
    expect(chips.map((c) => c.textContent)).toEqual(['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Science Fiction', 'Thriller'])
  })

  it('narrows a search to one genre, and back again', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Horror' }))
    expect(screen.getByRole('button', { name: 'Horror' }).getAttribute('aria-pressed')).toBe('true')
    expect(optionTitles()).toEqual(['Zebra Nights'])

    await user.click(screen.getByRole('button', { name: 'Horror' }))
    expect(optionTitles()).toEqual(['Zebra Crossing', 'Zebra Nights'])
  })

  it('names the genre when nothing matches, and offers all matches', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Romance' }))

    expect(await screen.findByText(/No romance movies match “zebra”\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Show all 2 matches' }))
    expect(optionTitles()).toEqual(['Zebra Crossing', 'Zebra Nights'])
  })

  it('says when a genre is hiding matches', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Horror' }))
    expect(screen.getByRole('status').textContent).toContain('Showing Horror only · 1 more match in all genres')

    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(optionTitles()).toEqual(['Zebra Crossing', 'Zebra Nights'])
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('forgets the genre once the search is closed', async () => {
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))
    await user.click(screen.getByRole('button', { name: 'Horror' }))
    expect(optionTitles()).toEqual(['Zebra Nights'])

    await user.keyboard('{Escape}')
    await user.clear(box())
    await user.type(box(), 'zebra')
    await waitFor(() => expect(options()).toHaveLength(2))
    expect(screen.getByRole('button', { name: 'Horror' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('also lists catalog movies of that genre from just a chip, up to seven', async () => {
    const { user } = await open()
    await user.type(box(), 'a')
    await user.click(await screen.findByRole('button', { name: 'Drama' }))
    await user.clear(box())

    await waitFor(() => expect(options().length).toBeGreaterThan(0))
    expect(options().length).toBeLessThanOrEqual(7)
    for (const li of options()) expect(byId([...MOVIES].find((m) => m.title === li.querySelector('.sbar__title').textContent).id).genres).toContain('Drama')
  })

  it('clears the chip with the clear button too', async () => {
    const { user } = await open()
    await user.type(box(), 'a')
    await user.click(await screen.findByRole('button', { name: 'Drama' }))
    await user.clear(box())
    await waitFor(() => expect(options().length).toBeGreaterThan(0))

    await user.click(screen.getByRole('button', { name: 'Clear search' }))

    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('header search when live search is down', () => {
  it('falls back to the built-in catalog and says so', async () => {
    backend.failApi('GET /api/movies/search', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    await user.type(box(), 'dune')

    expect(await screen.findByText("Live search is unavailable, showing SceneIt's built-in movies.")).toBeTruthy()
    expect(optionTitles()).toContain(title('dune-part-two-2024'))
  })

  it('also falls back when TMDb itself is down', async () => {
    backend.tmdbDown()
    const { user } = await open()
    await user.type(box(), 'dune')
    expect(await screen.findByText(/Live search is unavailable/)).toBeTruthy()
  })

  it('falls back when the request never arrives', async () => {
    backend.failApi('GET /api/movies/search', { network: true })
    const { user } = await open()
    await user.type(box(), 'dune')
    expect(await screen.findByText(/Live search is unavailable/)).toBeTruthy()
  })
})

describe('the Rank a movie dialog', () => {
  const openDialog = async (user) => {
    await openMenuItem(user, 'Rank Movies')
    return screen.findByRole('dialog', { name: 'Rank a movie' })
  }

  it('opens with popular picks and the cursor in the search box', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)

    expect(within(dialog).getByText('Popular picks')).toBeTruthy()
    expect(within(dialog).getAllByRole('button', { name: /^Rank / }).length).toBe(8)
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox', { name: 'Search movies' }))
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('shows a result count after searching', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)

    await user.type(within(dialog).getByRole('searchbox'), 'zebra')

    expect(await within(dialog).findByText('2 results')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Rank Zebra Crossing' })).toBeTruthy()
  })

  it('says "1 result" in the singular, with year and genres', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)

    await user.type(within(dialog).getByRole('searchbox'), 'zebra crossing')

    expect(await within(dialog).findByText('1 result')).toBeTruthy()
    expect(within(dialog).getByText('2021 · Drama, Mystery')).toBeTruthy()
  })

  it('says nothing matched', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('searchbox'), 'qqqzzz')
    expect(await within(dialog).findByText('No movies match “qqqzzz”. Try another title.')).toBeTruthy()
  })

  it('falls back to the built-in catalog, with a warning, when live search fails', async () => {
    backend.failApi('GET /api/movies/search', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    const dialog = await openDialog(user)

    await user.type(within(dialog).getByRole('searchbox'), 'dune')

    expect((await within(dialog).findByRole('alert')).textContent).toBe(LIVE_ERROR)
    expect(within(dialog).getByRole('button', { name: `Rank ${title('dune-part-two-2024')}` })).toBeTruthy()
  })

  it('marks movies you have already ranked, and disables their button', async () => {
    backend.seedList(alice, ['dune-part-two-2024'])
    backend.tmdbKnows('dune-part-two-2024')
    const { user } = await open()
    const dialog = await openDialog(user)

    await user.type(within(dialog).getByRole('searchbox'), 'dune')

    const done = await within(dialog).findByRole('button', { name: `${title('dune-part-two-2024')} is already ranked` })
    expect(done.disabled).toBe(true)
    expect(done.textContent).toBe('Ranked')
  })

  // Issue #42: ranked picks used to stay in the list, greyed out, with nothing new to rank.
  // Two small tests instead of one long one: the first goes through the real
  // ranking flow for a single movie, the second seeds several rankings straight
  // into the backend (the flow itself is covered in ranking.test.jsx).
  const pickTitles = (dialog) => within(dialog).getAllByRole('button', { name: /^Rank / }).map((b) => b.getAttribute('aria-label').slice(5))

  it('drops a movie from the popular picks right after you rank it', async () => {
    const { user } = await open()
    const before = pickTitles(await openDialog(user))
    expect(before).toHaveLength(8)
    await user.click(screen.getByRole('button', { name: 'Close' }))

    const ranked = MOVIES.find((m) => m.title === before[0])
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: `Rank ${ranked.title}` }))
    await user.click(screen.getByRole('button', { name: /^Loved it/ }))
    await skipReview(user)
    await waitFor(() => expect(screen.getByRole('button', { name: 'See my list' }).disabled).toBe(false))
    await user.click(screen.getByRole('button', { name: 'See my list' }))
    await goTo('#/home')

    const after = pickTitles(await openDialog(user))
    expect(after).toHaveLength(8)
    expect(after).not.toContain(ranked.title)
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /is already ranked$/ })).toBeNull()
  })

  it('shows new movies in place of several that are already ranked', async () => {
    const first = await open()
    const before = pickTitles(await openDialog(first.user))
    expect(before).toHaveLength(8)

    const rankedIds = MOVIES.filter((m) => before.slice(0, 3).includes(m.title)).map((m) => m.id)
    backend.seedList(alice, rankedIds)
    const { user } = await relaunch(first, { as: alice, hash: '#/home' })
    await ready({ loggedIn: true })
    const dialog = await openDialog(user)

    const after = pickTitles(dialog)
    expect(after).toHaveLength(8)
    for (const id of rankedIds) expect(after).not.toContain(title(id))
    expect(within(dialog).queryByRole('button', { name: /is already ranked$/ })).toBeNull()
  })

  it('says so once every popular pick has been ranked', async () => {
    backend.seedList(alice, MOVIES.map((m) => m.id))
    const { user, store } = await open()
    await waitFor(() => expect(store.getState().tiers.flat()).toHaveLength(MOVIES.length))
    const dialog = await openDialog(user)

    expect(within(dialog).getByText("You've ranked all our popular picks. Search above for any other movie.")).toBeTruthy()
    expect(within(dialog).queryByText('Popular picks')).toBeNull()
  })

  it('opens a movie\'s details from its title, on top of the dialog', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('searchbox'), 'zebra crossing')
    await user.click(await within(dialog).findByRole('button', { name: 'Zebra Crossing' }))

    expect(await screen.findByRole('dialog', { name: 'Zebra Crossing' })).toBeTruthy()
    // Escape closes the details first, leaving the search open.
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Zebra Crossing' })).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Rank a movie' })).toBeTruthy()
  })

  it('restores page scrolling after ranking from details opened from search', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('searchbox'), 'zebra crossing')
    await user.click(await within(dialog).findByRole('button', { name: 'Zebra Crossing' }))
    const details = await screen.findByRole('dialog', { name: 'Zebra Crossing' })

    await user.click(within(details).getByRole('button', { name: 'Rank it' }))
    const ranking = await screen.findByRole('dialog', { name: /How did you feel about Zebra Crossing/ })
    expect(document.body.style.overflow).toBe('hidden')
    await user.click(within(ranking).getByRole('button', { name: 'Close without saving' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })

  it.each([
    ['the close button', async (user) => user.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', async (user) => user.keyboard('{Escape}')],
    ['clicking outside', async (user, dialog) => user.pointer({ keys: '[MouseLeft]', target: dialog.parentElement })],
  ])('closes with %s, and lets the page scroll again', async (_name, close) => {
    const { user } = await open()
    const dialog = await openDialog(user)

    await close(user, dialog)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rank a movie' })).toBeNull())
    expect(document.body.style.overflow).toBe('')
  })

  it('stays open when you click inside it', async () => {
    const { user } = await open()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('searchbox'))
    expect(screen.getByRole('dialog', { name: 'Rank a movie' })).toBeTruthy()
  })
})

describe('the Rank a movie dialog when logged out', () => {
  const logIn = async (user) => {
    await user.type(await screen.findByLabelText('Email or username'), 'alice_99@example.com')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.click(within(screen.getByLabelText('Password').closest('form')).getByRole('button', { name: 'Log in' }))
    await ready({ loggedIn: true })
  }

  it('sends you to log in from "Play Head-to-Head" instead of opening the dialog', async () => {
    const { user } = await open({ as: null })

    await user.click(await screen.findByRole('button', { name: /Play Head-to-Head/ }))

    expect(window.location.hash).toBe('#/login')
    expect(screen.queryByRole('dialog', { name: 'Rank a movie' })).toBeNull()
    await logIn(user)
    await waitFor(() => expect(window.location.hash).toBe('#/home'))
  })

  it('says "Log in to rank" on a movie\'s details, and sends you to log in', async () => {
    const { user } = await open({ as: null })
    await user.type(box(), 'zebra crossing')
    await waitFor(() => expect(options()).toHaveLength(1))
    await user.click(options()[0])
    const details = await screen.findByRole('dialog', { name: 'Zebra Crossing' })

    await user.click(within(details).getByRole('button', { name: 'Log in to rank' }))

    expect(window.location.hash).toBe('#/login')
    expect(screen.queryByRole('dialog', { name: 'Zebra Crossing' })).toBeNull()
    await logIn(user)
  })

  it('opens the Rank a movie dialog after logging in from "Play Head-to-Head"', async () => {
    const { user } = await open({ as: null })
    await user.click(await screen.findByRole('button', { name: /Play Head-to-Head/ }))

    await logIn(user)

    expect(await screen.findByRole('dialog', { name: 'Rank a movie' })).toBeTruthy()
    expect(window.location.hash).toBe('#/home')
  })

  it('reopens the movie\'s details after logging in from "Log in to rank"', async () => {
    const { user } = await open({ as: null })
    await user.type(box(), 'zebra crossing')
    await waitFor(() => expect(options()).toHaveLength(1))
    await user.click(options()[0])
    const details = await screen.findByRole('dialog', { name: 'Zebra Crossing' })
    await user.click(within(details).getByRole('button', { name: 'Log in to rank' }))

    await logIn(user)

    const reopened = await screen.findByRole('dialog', { name: 'Zebra Crossing' })
    expect(within(reopened).queryByRole('button', { name: 'Log in to rank' })).toBeNull()
  })
})

describe('from the Profile menu', () => {
  it('opens the same dialog from "Rank Movies"', async () => {
    const { user } = await open()
    await openMenuItem(user, 'Rank Movies')
    expect(await screen.findByRole('dialog', { name: 'Rank a movie' })).toBeTruthy()
  })
})

describe('header search actors', () => {
  beforeEach(() => {
    const drama = backend.addTmdbMovie({ id: 920101, title: 'Heart of Salt', year: 2012, genres: ['Drama'] })
    const horror = backend.addTmdbMovie({ id: 920102, title: 'Salt Ghost', year: 2018, genres: ['Horror'] })
    backend.addTmdbPerson({ id: 7001, name: 'Odette Quill', movies: [{ ...drama, popularity: 10 }, { ...horror, popularity: 50 }] })
  })
  const actorButton = () => within(screen.getByRole('group', { name: 'Actors' })).getByRole('button', { name: /Odette Quill/ })

  it('shows a matching actor above the movies', async () => {
    const { user } = await open()
    await user.type(box(), 'odette')

    expect(await screen.findByRole('group', { name: 'Actors' })).toBeTruthy()
    expect(actorButton()).toBeTruthy()
  })

  it("lists the actor's movies when you pick them, narrowed by genre", async () => {
    const { user } = await open()
    await user.type(box(), 'odette')
    await user.click(await waitFor(() => actorButton()))

    await waitFor(() => expect(optionTitles()).toEqual(['Salt Ghost', 'Heart of Salt']))
    expect(screen.getByText('Movies with Odette Quill')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Drama' }))
    expect(optionTitles()).toEqual(['Heart of Salt'])
  })

  it('goes back to the search results, and opens a movie from the actor\'s list', async () => {
    const { user } = await open()
    await user.type(box(), 'odette')
    await user.click(await waitFor(() => actorButton()))
    await waitFor(() => expect(options()).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Back to results' }))
    expect(await waitFor(() => actorButton())).toBeTruthy()

    await user.click(actorButton())
    await waitFor(() => expect(options()).toHaveLength(2))
    await user.click(options()[1])
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('still finds movies when the actor lookup fails', async () => {
    backend.failApi('GET /api/movies/actors', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    await user.type(box(), 'zebra')
    await waitFor(() => expect(optionTitles()).toEqual(['Zebra Crossing', 'Zebra Nights']))
    expect(screen.queryByRole('group', { name: 'Actors' })).toBeNull()
  })
})
