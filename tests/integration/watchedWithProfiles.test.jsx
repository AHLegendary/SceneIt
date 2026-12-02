import { beforeEach, describe, expect, it, vi } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, launch, ready, relaunch, screen, waitFor, within } from './helpers/harness.js'

// Watched-with tags on profiles and where their notifications lead
// (20261202040000_watched_with_profiles.sql):
//   * a tag shows up in "Watched with friends" on BOTH people's profiles;
//   * a watched_with notification opens the tagger's review when there is one
//     (shown under Community in the nav), otherwise the tagger's profile with
//     the movie picked out in that row.

const A = MOVIES.find((m) => m.id === 'inception-2010')
const DUNE = MOVIES.find((m) => m.id === 'dune-part-two-2024')

let backend
let alice // the one tagging
let nina // her friend
let priv // a private friend of alice's
let zed // a stranger

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  nina = backend.addUser({ username: 'nina' })
  priv = backend.addUser({ username: 'priv', is_public: false })
  zed = backend.addUser({ username: 'zed' })
  backend.addFriendship(nina, alice)
  backend.addFriendship(alice, priv)
})

async function open(hash, as) {
  const app = await launch({ backend, as, hash })
  await ready({ loggedIn: Boolean(as) })
  return app
}

const rowOf = () => screen.findByRole('region', { name: 'Watched with friends' })
const cards = (region) => within(region).queryAllByRole('group').map((g) => [g.getAttribute('aria-label'), g.querySelector('.wwith__who').textContent])
const bell = () => screen.getByRole('button', { name: /^Notifications/ })
const navButton = (name) => within(screen.getByRole('navigation', { name: /main/i })).getByRole('button', { name })

describe('Watched with friends on profiles', () => {
  it('a tag made in the ranking flow shows on both profiles', async () => {
    const app = await open('#/my-list', alice)
    const { user } = app
    backend.tmdbKnows(A.id)
    await user.click(await screen.findByRole('button', { name: /^Rank a movie$/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Rank a movie' })
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search movies' }), A.title)
    await user.click(await within(dialog).findByRole('button', { name: `Rank ${A.title}` }))
    await user.click(screen.getByRole('button', { name: /^Loved it/ }))
    const withBox = await screen.findByRole('combobox', { name: /Watched with/ })
    await user.click(withBox)
    await user.type(withBox, 'ni{Enter}')
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })

    // Alice's own profile: "with nina".
    window.location.hash = '#/profile'
    await waitFor(async () => expect(cards(await rowOf())).toEqual([[A.title, 'with nina']]))

    // Nina's own profile: "with Alice_99".
    const asNina = await relaunch(app, { as: nina, hash: '#/profile' })
    await ready({ loggedIn: true })
    await waitFor(async () => expect(cards(await rowOf())).toEqual([[A.title, 'with Alice_99']]))

    // Nina looking at Alice's profile: she shows up as "you".
    await relaunch(asNina, { as: nina, hash: '#/u/Alice_99' })
    await ready({ loggedIn: true })
    await waitFor(async () => expect(cards(await rowOf())).toEqual([[A.title, 'with you']]))
  })

  it('one card per movie, listing everyone, newest tag first', async () => {
    const arni = backend.addUser({ username: 'arni' })
    backend.addFriendship(alice, arni)
    backend.seedList(alice, [A.id, DUNE.id])
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [nina.id, arni.id])
    backend.advanceTime(1000)
    backend.setWatchedWith(alice.id, A.tmdb_id, [nina.id])
    await open('#/u/Alice_99', zed)
    await waitFor(async () => expect(cards(await rowOf())).toEqual([[A.title, 'with nina'], [DUNE.title, 'with arni and nina']]))
    expect(within(await rowOf()).getByRole('link', { name: 'arni' }).getAttribute('href')).toBe('#/u/arni')
  })

  it("leaves out a private friend's tag for someone who can't see them", async () => {
    backend.seedList(alice, [DUNE.id])
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [priv.id])
    await open('#/u/Alice_99', zed)
    expect(await within(await rowOf()).findByText(/No movies watched with friends yet/)).toBeTruthy()
  })

  it('an untagged friend disappears from both profiles', async () => {
    backend.seedList(alice, [DUNE.id])
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [nina.id])
    backend.removeMyWatchedWith(nina.id, alice.id, DUNE.tmdb_id)
    await open('#/profile', nina)
    expect(await within(await rowOf()).findByText(/No movies watched with friends yet/)).toBeTruthy()
  })

  it('a failed load offers Try again', async () => {
    backend.seedList(alice, [DUNE.id])
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [nina.id])
    backend.failRpc('get_watched_with_for_user', 'boom')
    const { user } = await open('#/u/Alice_99', zed)
    const tryAgain = await waitFor(() => within(screen.getByRole('region', { name: 'Watched with friends' })).getByRole('button', { name: 'Try again' }))
    backend.failures = [] // the network is back
    await user.click(tryAgain)
    await waitFor(async () => expect(cards(await rowOf())).toEqual([[DUNE.title, 'with nina']]))
  })
})

describe('where a watched-with notification leads', () => {
  it('no review: the tagger’s profile with the movie picked out', async () => {
    backend.seedList(alice, [DUNE.id])
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [nina.id])
    const { user } = await open('#/home', nina)
    await waitFor(() => expect(bell().getAttribute('aria-label')).toMatch(/1 unseen/))
    await user.click(bell())
    await user.click(await screen.findByRole('button', { name: new RegExp(`Alice_99 tagged you as watching ${DUNE.title}`) }))

    await waitFor(() => expect(window.location.hash).toBe(`#/u/Alice_99/watched-with/${DUNE.tmdb_id}`))
    const picked = await screen.findByRole('group', { name: DUNE.title, current: true })
    expect(picked.classList.contains('is-flash')).toBe(true)
    await waitFor(() => {
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'center' })
      expect(Element.prototype.scrollIntoView.mock.contexts).toContain(picked)
    })
    expect(screen.getByRole('heading', { name: 'Alice_99' })).toBeTruthy()
  })

  it('with a review: the review, shown under Community', async () => {
    backend.seedList(alice, [DUNE.id])
    const review = backend.addReview(alice, DUNE.id, { body: 'Saw it with nina.' })
    backend.setWatchedWith(alice.id, DUNE.tmdb_id, [nina.id])
    const { user } = await open('#/home', nina)
    await waitFor(() => expect(bell().getAttribute('aria-label')).toMatch(/1 unseen/))
    await user.click(bell())
    await user.click(await screen.findByRole('button', { name: new RegExp(`Alice_99 tagged you as watching ${DUNE.title}`) }))

    await waitFor(() => expect(window.location.hash).toBe(`#/u/Alice_99/review/${review.id}`))
    expect(await screen.findByText('Saw it with nina.')).toBeTruthy()
    expect(navButton('Community').getAttribute('aria-current')).toBe('page')
  })

  it('a stale link (tag since removed) just shows the profile', async () => {
    backend.seedList(alice, [DUNE.id])
    await open(`#/u/Alice_99/watched-with/${DUNE.tmdb_id}`, nina)
    expect(await within(await rowOf()).findByText(/No movies watched with friends yet/)).toBeTruthy()
    expect(screen.queryByRole('group', { current: true })).toBeNull()
  })
})
