import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import MOVIES from '../../src/data/movies.json'
import { formatVotes } from '../../src/lib/movieDetails.js'
import { FakeBackend, act, launch, ready, screen, skipReview, waitFor, within } from './helpers/harness.js'

const DUNE = MOVIES.find((m) => m.id === 'dune-part-two-2024')
const ids = (n) => MOVIES.filter((m) => m.id !== DUNE.id).slice(0, n).map((m) => m.id)

let backend
let alice
let bob

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  bob = backend.addUser({ username: 'bob' })
  backend.tmdbKnows(DUNE.id)
  // Scores always come from the live lookup, for catalog movies too.
  backend.addOmdbScores(DUNE.imdb_id, { imdb: 8.4, votes: DUNE.ratings.imdb_votes, rt: 92 })
  backend.addTmdbMovie({ id: 940001, title: 'Quokka Road', year: 2022, genres: ['Adventure', 'Comedy'], runtime: 100, director: 'Ana Auteur', cast: ['Cast One', 'Cast Two', 'Cast Three'], overview: 'A quokka drives across Australia.' })
})

async function open({ as = alice } = {}) {
  const app = await launch({ backend, as, hash: '#/home' })
  await ready({ loggedIn: Boolean(as) })
  return app
}

// Opens a movie's details from the header search.
async function showDetails(user, query, name = query) {
  const box = within(screen.getByRole('search')).getByRole('combobox', { name: 'Search movies' })
  await user.clear(box)
  await user.type(box, query)
  await user.click(await screen.findByRole('option', { name: new RegExp(name, 'i') }))
  return screen.findByRole('dialog', { name })
}
const dune = (user) => showDetails(user, 'Dune: Part Two', 'Dune: Part Two')
// The stat box with this label ("IMDb" is also a link, so match the label element).
const stat = (dialog, label) => [...dialog.querySelectorAll('.gstat__label')].find((el) => el.textContent === label)?.closest('.gstat') ?? null
// True once a tile has stopped loading (it is always there; while loading it shows a skeleton).
const settled = (dialog, label) => { const tile = stat(dialog, label); return Boolean(tile) && !tile.hasAttribute('aria-busy') }
const TILES = ['Your rank', 'Community', 'IMDb', 'Rotten Tomatoes']
const tileLabels = (dialog) => [...dialog.querySelectorAll('.gstat__label')].map((el) => el.textContent)

describe('a catalog movie', () => {
  it('shows its facts, tagline, overview and credits', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    expect(within(dialog).getByText('2024 · 2h 47m · Science Fiction, Adventure')).toBeTruthy()
    expect(within(dialog).getByText(DUNE.tagline)).toBeTruthy()
    expect(within(dialog).getByText(DUNE.overview)).toBeTruthy()
    expect(within(dialog).getByText('Director')).toBeTruthy()
    expect(within(dialog).getByText('Denis Villeneuve')).toBeTruthy()
    expect(within(dialog).getByText(DUNE.cast.join(', '))).toBeTruthy()
  })

  it('shows its IMDb and Rotten Tomatoes scores', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toContain('8.4')
    expect(stat(dialog, 'IMDb').textContent).toContain(formatVotes(DUNE.ratings.imdb_votes))
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('92%')
  })

  it('falls back to the catalog\'s Rotten Tomatoes score when the live lookup has none (#138)', async () => {
    backend.addOmdbScores(DUNE.imdb_id, { imdb: 8.4, votes: DUNE.ratings.imdb_votes, rt: null })
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'Rotten Tomatoes')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toContain('8.4')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain(`${DUNE.ratings.rt}%`)
  })

  it('links to IMDb and TMDB', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    expect(within(dialog).getByRole('link', { name: 'IMDb' }).getAttribute('href')).toBe(`https://www.imdb.com/title/${DUNE.imdb_id}/`)
    expect(within(dialog).getByRole('link', { name: 'TMDB' }).getAttribute('href')).toBe(`https://www.themoviedb.org/movie/${DUNE.tmdb_id}`)
  })

  it('does not fetch details from the API (the catalog already has them)', async () => {
    const { user } = await open()
    await dune(user)
    await new Promise((r) => setTimeout(r, 200))
    expect(backend.callsTo(`fetch:GET /api/movies/${DUNE.tmdb_id}`)).toHaveLength(0)
  })
})

describe('your rank', () => {
  it('says "Not ranked" and offers Rank it', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    expect(stat(dialog, 'Your rank').textContent).toContain('Not ranked')
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
    expect(stat(dialog, 'Your rank').textContent).not.toContain('Your score')
  })

  it('starts ranking from Rank it', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    await user.click(within(dialog).getByRole('button', { name: 'Rank it' }))

    expect(await screen.findByRole('heading', { name: `How did you feel about ${DUNE.title}?` })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: DUNE.title })).toBeNull()
  })

  it('shows your rank, and says scores come at ten movies', async () => {
    backend.seedList(alice, [DUNE.id, ...ids(2)])
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(stat(dialog, 'Your rank').textContent).toContain('#1'))
    expect(stat(dialog, 'Your rank').textContent).toContain('of 3')
    expect(stat(dialog, 'Your rank').textContent).toContain('Your score at 10 movies')
    expect(within(dialog).getByText('Ranked #1')).toBeTruthy()
  })

  it('shows your score once you have ranked ten', async () => {
    backend.seedList(alice, [DUNE.id, ...ids(9)])
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(stat(dialog, 'Your rank').textContent).toContain('Your score 10.0'))
    expect(tileLabels(dialog)).toEqual(TILES)
  })

  it('marks a tie', async () => {
    backend.seedList(alice, [ids(1)[0], { movie: DUNE.id, tied: true }])
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(stat(dialog, 'Your rank').textContent).toContain('tied'))
  })

  it('offers Rerank when you have more than one movie, and starts it', async () => {
    backend.seedList(alice, [DUNE.id, ...ids(1)])
    const { user } = await open()
    const dialog = await dune(user)

    await user.click(await within(dialog).findByRole('button', { name: 'Rerank' }))

    expect(await screen.findByText('Keep your answer, or change it.')).toBeTruthy()
  })

  it('has no Rerank when it is your only movie', async () => {
    backend.seedList(alice, [DUNE.id])
    const { user } = await open()
    const dialog = await dune(user)

    await within(dialog).findByText('Ranked #1')
    expect(within(dialog).queryByRole('button', { name: 'Rerank' })).toBeNull()
  })
})

describe('community rank', () => {
  it('shows the weekly score and rank when others have ranked it this week', async () => {
    backend.seedList(bob, [DUNE.id])
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(stat(dialog, 'Community').textContent).toContain('8.0'))
    expect(stat(dialog, 'Community').textContent).toContain('#1 this week')
  })

  it('falls back to the monthly board when it was ranked earlier this month', async () => {
    backend.seedList(bob, [{ movie: DUNE.id, createdAt: backend.daysAgo(15) }])
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(stat(dialog, 'Community').textContent).toContain('this month'))
    expect(stat(dialog, 'Community').textContent).not.toContain('this week')
  })

  it('shows your own ranking in it too', async () => {
    backend.seedList(alice, [DUNE.id])
    const { user } = await open()
    const dialog = await dune(user)
    await waitFor(() => expect(stat(dialog, 'Community').textContent).toContain('#1 this week'))
  })

  it('says "Not ranked yet" when nobody has ranked the movie', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'Community')).toBe(true))
    expect(stat(dialog, 'Community').textContent).toBe('CommunityNot ranked yet')
  })

  it('shows a skeleton while the leaderboard loads', async () => {
    const { user } = await open()
    const gate = backend.hold('rpc:get_leaderboard')
    const dialog = await dune(user)

    expect(stat(dialog, 'Community').getAttribute('aria-busy')).toBe('true')
    expect(stat(dialog, 'Community').querySelector('.gstat__skeleton')).not.toBeNull()
    gate.release()
    await waitFor(() => expect(settled(dialog, 'Community')).toBe(true))
  })

  it('says it couldn\'t load (not "Not ranked yet") if the leaderboard fails, and the rest still works', async () => {
    backend.seedList(bob, [DUNE.id])
    backend.failRpc('get_leaderboard', 'boom')
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'Community')).toBe(true))
    expect(stat(dialog, 'Community').textContent).toBe("CommunityCouldn't load")
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
  })

  it('updates after you rank the movie yourself', async () => {
    const { user } = await open()
    const dialog = await dune(user)
    await waitFor(() => expect(settled(dialog, 'Community')).toBe(true))
    expect(stat(dialog, 'Community').textContent).toContain('Not ranked yet')

    await user.click(within(dialog).getByRole('button', { name: 'Rank it' }))
    await user.click(await screen.findByRole('button', { name: /^Loved it/ }))
    await skipReview(user)
    await waitFor(() => expect(screen.getByRole('button', { name: 'See my list' }).disabled).toBe(false))
    expect(backend.rankingOf(alice, DUNE.tmdb_id)).not.toBeNull()
  })
})

describe('when you are logged out', () => {
  it('keeps all four tiles: sign-in guidance for your rank, the public community score, outside scores', async () => {
    backend.seedList(bob, [DUNE.id])
    const { user } = await open({ as: null })
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(tileLabels(dialog)).toEqual(TILES)
    expect(stat(dialog, 'IMDb').textContent).toContain('8.4')
    expect(stat(dialog, 'Your rank').textContent).toBe('Your rankLog in to rank')
    await waitFor(() => expect(stat(dialog, 'Community').textContent).toContain('#1 this week'))
    expect(within(dialog).getByRole('button', { name: 'Log in to rank' })).toBeTruthy()
    expect(within(dialog).getByRole('region', { name: 'Where to watch' })).toBeTruthy()
  })
})

describe('a movie from live search', () => {
  it('fills in the runtime, tagline and credits from the API, next to the overview search already gave', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Quokka Road')

    expect(within(dialog).getByText('A quokka drives across Australia.')).toBeTruthy()
    expect(await within(dialog).findByText('Ana Auteur')).toBeTruthy()
    expect(within(dialog).getByText('The tagline of Quokka Road')).toBeTruthy()
    expect(within(dialog).getByText('2022 · 1h 40m · Adventure, Comedy')).toBeTruthy()
    expect(within(dialog).getByText('Ana Auteur')).toBeTruthy()
    expect(within(dialog).getByText('Cast One, Cast Two, Cast Three')).toBeTruthy()
  })

  it('shows "Loading details…" for a movie that arrives without an overview, then the details', async () => {
    backend.addTmdbMovie({ id: 940002, title: 'Bare Bones', year: 2018, overview: '', runtime: 95 })
    const gate = backend.hold('GET /api/movies/940002')
    const { user } = await open()
    const dialog = await showDetails(user, 'Bare Bones')

    expect(within(dialog).getByText('Loading details…').getAttribute('aria-busy')).toBe('true')
    gate.release()

    await waitFor(() => expect(within(dialog).queryByText('Loading details…')).toBeNull())
    expect(within(dialog).getByText('Jane Director')).toBeTruthy()
    expect(within(dialog).getByText(/1h 35m/)).toBeTruthy()
  })

  it('links to TMDB only, since it has no IMDb id', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Quokka Road')

    expect(within(dialog).getByRole('link', { name: 'TMDB' }).getAttribute('href')).toBe('https://www.themoviedb.org/movie/940001')
    expect(within(dialog).queryByRole('link', { name: 'IMDb' })).toBeNull()
    // With no IMDb id there are no scores to find, and the panel says so once it knows.
    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbNot available')
  })

  it('stops loading and leaves the credits out if the details can\'t be fetched', async () => {
    backend.addTmdbMovie({ id: 940003, title: 'Lost Details', year: 2017, overview: '' })
    backend.failApi('GET /api/movies/940003', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    const dialog = await showDetails(user, 'Lost Details')

    await waitFor(() => expect(within(dialog).queryByText('Loading details…')).toBeNull())
    expect(dialog.querySelector('.glass__credits')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
  })

  it('still shows what search already knew if the extra details can\'t be fetched', async () => {
    backend.failApi('GET /api/movies/940001', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    const dialog = await showDetails(user, 'Quokka Road')

    expect(within(dialog).getByText('A quokka drives across Australia.')).toBeTruthy()
    await waitFor(() => expect(backend.callsTo('fetch:GET /api/movies/940001')).toHaveLength(1))
    expect(dialog.querySelector('.glass__credits')).toBeNull()
  })

  it('fetches the details once, however often you open it', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Quokka Road')
    await within(dialog).findByText('A quokka drives across Australia.')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    const box = within(screen.getByRole('search')).getByRole('combobox', { name: 'Search movies' })
    await user.clear(box)
    await user.type(box, 'Quokka Road')
    await user.click(await screen.findByRole('option', { name: /Quokka Road/ }))

    expect(await screen.findByRole('dialog', { name: 'Quokka Road' })).toBeTruthy()
    expect(backend.callsTo('fetch:GET /api/movies/940001')).toHaveLength(1)
  })
})

describe('outside scores for a movie from live search', () => {
  beforeEach(() => {
    backend.addTmdbMovie({ id: 990001, title: 'Scored Film', year: 2022, imdb_id: 'tt9900010' })
    backend.addOmdbScores('tt9900010', { imdb: 8.1, votes: 1234567, rt: 91 })
  })
  const ratingsCalls = () => backend.callsTo('fetch:GET /api/movies/ratings')
  // Resolves once a ratings request has been answered (or has failed) and the
  // page has had the chance to react, so "nothing shows" can be asserted
  // without sleeping and hoping that was long enough.
  const waitForRatingsToFinish = async (count = 1) => {
    await waitFor(() => expect(backend.callsTo('fetched:GET /api/movies/ratings')).toHaveLength(count))
    await act(async () => {})
  }
  const waitForScores = (dialog) => waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))

  it('shows IMDb and Rotten Tomatoes scores once they arrive', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForScores(dialog)
    expect(stat(dialog, 'IMDb').textContent).toContain('8.1')
    expect(stat(dialog, 'IMDb').textContent).toContain(formatVotes(1234567))
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('91%')
  })

  it('adds an IMDb link, since the server found the IMDb id', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForScores(dialog)
    expect(within(dialog).getByRole('link', { name: 'IMDb' }).getAttribute('href')).toBe('https://www.imdb.com/title/tt9900010/')
  })

  it('works for logged-out visitors too', async () => {
    const { user } = await open({ as: null })
    const dialog = await showDetails(user, 'Scored Film')

    await waitForScores(dialog)
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('91%')
  })

  it('keeps the panel usable while the scores load, and fills them in afterwards', async () => {
    const gate = backend.hold('GET /api/movies/ratings')
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
    expect(settled(dialog, 'IMDb')).toBe(false)
    gate.release()

    await waitForScores(dialog)
  })

  it('says "Not available" for Rotten Tomatoes when it has no score', async () => {
    backend.addOmdbScores('tt9900010', { imdb: 6.4, votes: 900, rt: null })
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForScores(dialog)
    expect(stat(dialog, 'IMDb').textContent).toContain('6.4')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe('Rotten TomatoesNot available')
  })

  it('says "Not available" for IMDb when it has no score', async () => {
    backend.addOmdbScores('tt9900010', { imdb: null, votes: null, rt: 55 })
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitFor(() => expect(settled(dialog, 'Rotten Tomatoes')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbNot available')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('55%')
  })

  it('says "Not available" for both, with no error, when no scores exist', async () => {
    backend.omdb.ratings.clear()
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbNot available')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe('Rotten TomatoesNot available')
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('says "Not available" to logged-out visitors too', async () => {
    backend.addOmdbScores('tt9900010', { imdb: 7.0, votes: 500, rt: null })
    const { user } = await open({ as: null })
    const dialog = await showDetails(user, 'Scored Film')

    await waitFor(() => expect(settled(dialog, 'Rotten Tomatoes')).toBe(true))
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('Not available')
  })

  it('shows loading skeletons, not "Not available", until it knows', async () => {
    const gate = backend.hold('GET /api/movies/ratings')
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    expect(stat(dialog, 'IMDb').querySelector('.gstat__skeleton')).not.toBeNull()
    expect(stat(dialog, 'Rotten Tomatoes').querySelector('.gstat__skeleton')).not.toBeNull()
    expect(within(dialog).queryByText('Not available')).toBeNull()
    gate.release()
    await waitForScores(dialog)
  })

  it('says "Unavailable now", rather than "Not available", when the daily OMDb budget is used up', async () => {
    backend.setOmdbUsage(900)
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForRatingsToFinish()
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbUnavailable now')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe('Rotten TomatoesUnavailable now')
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('says the scores couldn\'t load (distinct from "Not available") when they fail, and tries again next time', async () => {
    backend.failApi('GET /api/movies/ratings', { status: 502, body: { error: 'down' } }, { times: 1 })
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForRatingsToFinish()
    expect(stat(dialog, 'IMDb').textContent).toBe("IMDbCouldn't load")
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe("Rotten TomatoesCouldn't load")
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    const again = await showDetails(user, 'Scored Film')
    await waitForScores(again)
    expect(ratingsCalls()).toHaveLength(2)
  })

  it('asks the server once, however often you open the movie', async () => {
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')
    await waitForScores(dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    const box = within(screen.getByRole('search')).getByRole('combobox', { name: 'Search movies' })
    await user.clear(box)
    await user.type(box, 'Scored Film')
    await user.click(await screen.findByRole('option', { name: /Scored Film/ }))
    const reopened = await screen.findByRole('dialog', { name: 'Scored Film' })

    await waitForScores(reopened)
    expect(ratingsCalls()).toHaveLength(1)
  })

  it('doesn\'t depend on the other details loading', async () => {
    backend.failApi('GET /api/movies/990001', { status: 502, body: { error: 'down' } })
    const { user } = await open()
    const dialog = await showDetails(user, 'Scored Film')

    await waitForScores(dialog)
    expect(stat(dialog, 'IMDb').textContent).toContain('8.1')
  })

  it('asks for catalog movies too, and shows the live scores rather than the built-in ones', async () => {
    backend.addOmdbScores(DUNE.imdb_id, { imdb: 7.2, votes: 4321, rt: 64 })
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toContain('7.2')
    expect(stat(dialog, 'IMDb').textContent).not.toContain(String(DUNE.ratings.imdb))
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toContain('64%')
    expect(ratingsCalls()).toHaveLength(1)
  })

  it('says "Not available" for a catalog movie OMDb has no scores for, ignoring the built-in ones', async () => {
    backend.omdb.ratings.clear()
    const { user } = await open()
    const dialog = await dune(user)

    await waitFor(() => expect(settled(dialog, 'IMDb')).toBe(true))
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbNot available')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe('Rotten TomatoesNot available')
  })
})

describe('closing', () => {
  it('moves focus to the close button and stops the page scrolling', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Close' }))
    expect(document.body.style.overflow).toBe('hidden')
  })

  it.each([
    ['the close button', async (user, dialog) => user.click(within(dialog).getByRole('button', { name: 'Close' }))],
    ['Escape', async (user) => user.keyboard('{Escape}')],
    ['clicking the backdrop', async (user, dialog) => user.click(dialog.parentElement)],
  ])('closes with %s, and lets the page scroll again', async (_name, close) => {
    const { user } = await open()
    const dialog = await dune(user)

    await close(user, dialog)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: DUNE.title })).toBeNull())
    expect(document.body.style.overflow).toBe('')
  })

  it('stays open when you click inside the card', async () => {
    const { user } = await open()
    const dialog = await dune(user)
    await user.click(within(dialog).getByText(DUNE.overview))
    expect(screen.getByRole('dialog', { name: DUNE.title })).toBeTruthy()
  })

  it('stays open if you start a click inside the card and release on the backdrop', async () => {
    const { user } = await open()
    const dialog = await dune(user)

    fireEvent.pointerDown(dialog)
    fireEvent.click(dialog.parentElement)

    expect(screen.getByRole('dialog', { name: DUNE.title })).toBeTruthy()
  })
})

describe('keyboard focus', () => {
  it('wraps Tab and Shift+Tab inside the popup instead of reaching the page behind', async () => {
    const { user } = await open()
    const dialog = await dune(user)
    const items = [...dialog.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    const first = items[0]
    const last = items[items.length - 1]
    expect(document.activeElement).toBe(first) // Close button

    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)

    await user.tab()
    expect(document.activeElement).toBe(first)
  })
})

describe('where to watch', () => {
  const US = {
    link: 'https://www.themoviedb.org/movie/x/watch?locale=US',
    flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg', display_priority: 1 }],
    rent: [{ provider_id: 2, provider_name: 'Apple TV', logo_path: null, display_priority: 2 }],
    buy: [],
  }

  it('lists the streaming, rent and buy services, with logos that link to TMDb', async () => {
    backend.setWatchProviders(DUNE.tmdb_id, US)
    const { user } = await open()
    const dialog = await dune(user)

    const section = await within(dialog).findByRole('region', { name: 'Where to watch' })
    expect(within(section).getByText('Stream')).toBeTruthy()
    expect(within(section).getByText('Rent')).toBeTruthy()
    expect(within(section).queryByText('Buy')).toBeNull()
    const netflix = within(section).getByRole('link', { name: 'Netflix, stream, opens TMDb' })
    expect(netflix.getAttribute('href')).toBe(US.link)
    expect(netflix.querySelector('img').getAttribute('src')).toContain('/netflix.jpg')
    expect(within(section).getByRole('link', { name: 'Apple TV, rent, opens TMDb' }).textContent).toBe('Apple TV')
  })

  it('says so, with the attribution, when no service has the movie', async () => {
    const { user } = await open()
    const dialog = await dune(user)
    const section = within(dialog).getByRole('region', { name: 'Where to watch' })
    expect(await within(section).findByText('Not streaming, for rent or for sale in the US right now.')).toBeTruthy()
    expect(within(section).getByText('Options and prices by JustWatch, via TMDb.')).toBeTruthy()
  })

  it('says it is checking while the lookup runs', async () => {
    const gate = backend.hold('GET /api/movies/providers')
    const { user } = await open()
    const dialog = await dune(user)
    const section = within(dialog).getByRole('region', { name: 'Where to watch' })
    expect(within(section).getByText(/Checking streaming/).getAttribute('aria-busy')).toBe('true')
    gate.release()
    expect(await within(section).findByText(/Not streaming/)).toBeTruthy()
  })

  it('stays visible with a retry when the lookup fails, and the panel still works', async () => {
    backend.setWatchProviders(DUNE.tmdb_id, US)
    backend.tmdb.failing.add(DUNE.tmdb_id)
    const { user } = await open()
    const dialog = await dune(user)
    const section = within(dialog).getByRole('region', { name: 'Where to watch' })
    expect(await within(section).findByText(/Couldn't load where to watch/)).toBeTruthy()
    expect(within(dialog).getByText(DUNE.overview)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()

    backend.tmdb.failing.delete(DUNE.tmdb_id)
    await user.click(within(section).getByRole('button', { name: 'Try again' }))
    expect(await within(section).findByRole('link', { name: 'Netflix, stream, opens TMDb' })).toBeTruthy()
  })
})

// The shared details regression gate: the same four tiles and the Where to
// watch section for every movie, whichever page opened it, in every state.
describe('regression gate: every movie, every entry point', () => {
  const tileTexts = (dialog) => TILES.map((label) => stat(dialog, label)?.textContent ?? null)
  const allSettled = (dialog) => waitFor(() => expect(TILES.every((label) => settled(dialog, label))).toBe(true))

  it('keeps the four tiles and Where to watch for a movie with almost nothing known about it', async () => {
    backend.addTmdbMovie({ id: 940010, title: 'Sparse Film', year: 2001, genres: [], overview: '', runtime: null, director: null, cast: [] })
    const { user } = await open()
    const dialog = await showDetails(user, 'Sparse Film')

    await allSettled(dialog)
    expect(tileLabels(dialog)).toEqual(TILES)
    expect(tileTexts(dialog)).toEqual(['Your rankNot ranked', 'CommunityNot ranked yet', 'IMDbNot available', 'Rotten TomatoesNot available'])
    expect(within(dialog).getByRole('region', { name: 'Where to watch' })).toBeTruthy()
    expect(within(dialog).getByRole('heading', { name: 'Sparse Film' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Rank it' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Save to watchlist' })).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: 'TMDB' })).toBeTruthy()
  })

  it('says "Not available" (not an error) when TMDb doesn\'t know the movie id', async () => {
    backend.addTmdbMovie({ id: 940011, title: 'Ghost Film', year: 2001 })
    const { user } = await open()
    // Search finds it, then TMDb forgets it: the details and scores lookups get a 404.
    const box = within(screen.getByRole('search')).getByRole('combobox', { name: 'Search movies' })
    await user.type(box, 'Ghost Film')
    const option = await screen.findByRole('option', { name: /Ghost Film/ })
    backend.tmdb.movies = backend.tmdb.movies.filter((m) => m.id !== 940011)
    await user.click(option)
    const dialog = await screen.findByRole('dialog', { name: 'Ghost Film' })

    await allSettled(dialog)
    expect(stat(dialog, 'IMDb').textContent).toBe('IMDbNot available')
    expect(stat(dialog, 'Rotten Tomatoes').textContent).toBe('Rotten TomatoesNot available')
    const section = within(dialog).getByRole('region', { name: 'Where to watch' })
    expect(await within(section).findByText('Not available for this movie.')).toBeTruthy()
    expect(within(section).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('keeps every tile and Where to watch when TMDb and OMDb are both down', async () => {
    backend.tmdbDown()
    backend.omdb.down = true
    const { user } = await open()
    const dialog = await dune(user)

    await allSettled(dialog)
    expect(tileTexts(dialog)).toEqual(['Your rankNot ranked', 'CommunityNot ranked yet', "IMDbCouldn't load", "Rotten TomatoesCouldn't load"])
    const section = within(dialog).getByRole('region', { name: 'Where to watch' })
    expect(await within(section).findByText(/Couldn't load where to watch/)).toBeTruthy()
    // Everything the catalog already knows still shows.
    expect(within(dialog).getByText(DUNE.overview)).toBeTruthy()
    expect(within(dialog).getByText('Denis Villeneuve')).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: 'IMDb' })).toBeTruthy()
  })

  it('shows the same movie the same way from search, the Home rows and the leaderboard', async () => {
    backend.addTmdbMovie({ id: 990020, title: 'Everywhere Film', year: 2021, imdb_id: 'tt9900020', trending: true, saved: true })
    backend.addOmdbScores('tt9900020', { imdb: 7.7, votes: 4200, rt: 81 })
    backend.setWatchProviders(990020, { link: 'https://www.themoviedb.org/movie/990020/watch', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.jpg', display_priority: 1 }] })
    backend.seedList(bob, [990020])
    backend.seedList(alice, [990020, ...ids(1)])
    const { user } = await open()

    const seen = []
    const readDialog = async (dialog) => {
      await allSettled(dialog)
      await within(dialog).findByRole('link', { name: 'Netflix, stream, opens TMDb' })
      seen.push(tileTexts(dialog))
      await user.click(within(dialog).getByRole('button', { name: 'Close' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Everywhere Film' })).toBeNull())
    }

    await readDialog(await showDetails(user, 'Everywhere Film'))

    const trending = document.querySelector('section.row-section[aria-label="Trending Now"]')
    await user.click(await within(trending).findByRole('button', { name: 'Everywhere Film (2021)' }))
    await readDialog(await screen.findByRole('dialog', { name: 'Everywhere Film' }))

    const top = document.querySelector('section.row-section[aria-label="Top Ranked by the Community"]')
    await user.click(await within(top).findByRole('button', { name: 'Everywhere Film (2021)' }))
    await readDialog(await screen.findByRole('dialog', { name: 'Everywhere Film' }))

    expect(seen).toHaveLength(3)
    expect(seen[0][0]).toContain('#1')
    expect(seen[0][1]).toContain('this week')
    expect(seen[0][2]).toContain('7.7')
    expect(seen[0][3]).toContain('81%')
    expect(seen[1]).toEqual(seen[0])
    expect(seen[2]).toEqual(seen[0])
    // One shared movie object (tmdb_id normalised to one id), so the scores are asked for once.
    expect(backend.callsTo('fetch:GET /api/movies/ratings')).toHaveLength(1)
  })
})
