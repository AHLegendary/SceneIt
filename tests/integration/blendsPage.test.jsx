// Movie Blend's list page: creating a blend and answering invites.

import { beforeEach, describe, expect, it } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { compatibilityReport } from '../../src/features/blends/compatibility.js'
import { FakeBackend, launch, ready, screen, waitFor, within } from './helpers/harness.js'

const ids = (n) => MOVIES.slice(0, n).map((m) => m.id)

let backend
let alice
let bob
let cara

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  bob = backend.addUser({ username: 'bob' })
  cara = backend.addUser({ username: 'cara' })
})

async function open({ ranked = 15, friends = [bob, cara] } = {}) {
  backend.seedList(alice, ids(ranked))
  for (const f of friends) backend.addFriendship(alice, f)
  const app = await launch({ backend, as: alice, hash: '#/blends' })
  await ready({ loggedIn: true })
  return app
}

describe('creating a blend', () => {
  it('invites the picked friends and opens the new blend', async () => {
    const { user } = await open()
    await user.click((await screen.findAllByRole('button', { name: 'New Blend' }))[0])
    const form = screen.getByRole('heading', { name: 'New Blend' }).closest('form')
    const submit = within(form).getByRole('button', { name: 'Create and invite' })
    expect(submit.disabled).toBe(true)

    await user.click(within(form).getByRole('checkbox', { name: /bob/ }))
    expect(submit.disabled).toBe(false)
    await user.click(submit)

    await waitFor(() => expect(window.location.hash).toMatch(/^#\/blends\/.+/))
    expect(backend.blends).toHaveLength(1)
    expect(backend.blend_invites).toEqual([expect.objectContaining({ invitee_id: bob.id, status: 'pending' })])
  })

  it('can be cancelled without creating anything', async () => {
    const { user } = await open()
    await user.click((await screen.findAllByRole('button', { name: 'New Blend' }))[0])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('heading', { name: 'New Blend' })).toBeNull()
    expect(backend.blends).toHaveLength(0)
  })

  it('shows the error and offers "Try again" when creating fails', async () => {
    backend.failRpc('create_blend', 'boom', { times: 1 })
    const { user } = await open()
    await user.click((await screen.findAllByRole('button', { name: 'New Blend' }))[0])
    await user.click(screen.getByRole('checkbox', { name: /bob/ }))
    await user.click(screen.getByRole('button', { name: 'Create and invite' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain("Couldn't create the blend")
    expect(backend.blends).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(backend.blends).toHaveLength(1))
  })

  it('points to Find friends when you have none', async () => {
    await open({ friends: [] })
    expect(await screen.findByText('You need at least one friend to create a blend.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Find friends' }).getAttribute('href')).toBe('#/friends')
    expect(screen.queryByRole('button', { name: 'New Blend' })).toBeNull()
  })
})

describe('invites', () => {
  function invite() {
    const id = backend.addBlend(bob)
    return backend.addBlendInvite(id, bob, alice)
  }

  it('lists a pending invite and joins on Accept', async () => {
    const inv = invite()
    const { user } = await open({ ranked: 0, friends: [] })
    const section = within(await screen.findByRole('region', { name: 'Invites' }))
    expect(section.getByText('bob invited you')).toBeTruthy()

    await user.click(section.getByRole('button', { name: 'Accept' }))

    await waitFor(() => expect(window.location.hash).toBe(`#/blends/${inv.blend_id}`))
    expect(backend.isBlendMember(alice.id, inv.blend_id)).toBe(true)
  })

  it('drops the invite on Decline and stays on the page', async () => {
    const inv = invite()
    const { user } = await open({ ranked: 0, friends: [] })
    const section = within(await screen.findByRole('region', { name: 'Invites' }))

    await user.click(section.getByRole('button', { name: 'Decline' }))

    await waitFor(() => expect(screen.queryByRole('region', { name: 'Invites' })).toBeNull())
    expect(backend.isBlendMember(alice.id, inv.blend_id)).toBe(false)
    expect(window.location.hash).toBe('#/blends')
  })

  it('retries after a connection failure', async () => {
    invite()
    backend.failRpc('respond_to_blend_invite', 'boom', { times: 1 })
    const { user } = await open({ ranked: 0, friends: [] })
    await user.click(await screen.findByRole('button', { name: 'Accept' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain("Couldn't answer that invite")
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/blends\/.+/))
  })

  it('explains a full blend with Dismiss, no retry', async () => {
    const inv = invite()
    for (const n of ['d', 'e', 'f']) {
      backend.blend_members.push({ blend_id: inv.blend_id, user_id: backend.addUser({ username: n }).id, joined_at: backend.now() })
    }
    backend.blend_members.push({ blend_id: inv.blend_id, user_id: cara.id, joined_at: backend.now() })
    const { user } = await open({ ranked: 0, friends: [] })
    await user.click(await screen.findByRole('button', { name: 'Accept' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('This blend is full')
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull()
    await user.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the last seat', () => {
  it('tells whoever loses the race that the blend is full, not that the invite is invalid', async () => {
    const id = backend.addBlend(bob, ['d', 'e', 'f'].map((username) => backend.addUser({ username })))
    backend.addBlendInvite(id, bob, cara)
    backend.addBlendInvite(id, bob, alice)
    await open({ ranked: 0, friends: [] })
    await screen.findByRole('button', { name: 'Accept' })
    // Cara takes the last seat first, which expires Alice's invite.
    backend.respondToBlendInvite(cara.id, backend.blend_invites.find((i) => i.invitee_id === cara.id).id, true)
    const { default: userEvent } = await import('@testing-library/user-event')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Accept' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('This blend is full')
  })
})

describe('your blends', () => {
  const MANY = MOVIES.slice(0, 12).map((m) => m.id)

  it('shows each blend with real members, owner, compatibility, poster previews and Open Blend', async () => {
    backend.seedList(alice, MANY.slice(0, 10))
    backend.seedList(bob, [...MANY.slice(0, 10)].reverse().concat(MANY.slice(10)))
    const id = backend.addBlend(bob, [alice])
    await open({ ranked: 0, friends: [] })

    const card = (await screen.findByRole('link', { name: 'Open Blend: bob, Alice_99' })).closest('li')
    const c = within(card)
    expect(c.getByRole('heading', { name: 'bob, Alice_99' })).toBeTruthy()
    expect(c.getByText('2 of 5 people')).toBeTruthy()
    expect(c.getByText('Owner: bob')).toBeTruthy()
    expect(c.getByRole('list', { name: 'Members: bob, Alice_99. 3 open seats' })).toBeTruthy()
    // Reversed order: rank agreement 0, so only genre similarity counts (30%). Computed from the real lists.
    const entries = (order) => order.map((mid, rank) => ({ id: mid, rank, genres: MOVIES.find((m) => m.id === mid).genres }))
    const expected = compatibilityReport([entries([...MANY.slice(0, 10)].reverse().concat(MANY.slice(10))), entries(MANY.slice(0, 10))]).percent
    expect(expected).toBeGreaterThan(0)
    expect(expected).toBeLessThanOrEqual(30)
    await waitFor(() => expect(c.getByRole('meter', { name: 'Compatibility' }).getAttribute('aria-valuenow')).toBe(String(expected)))
    const thumbs = c.getByRole('list', { name: 'First recommendations' })
    const api = await (await backend.fetch('/api/blends/summary', { headers: { Authorization: `Bearer ${backend.browser.session.access_token}` } })).json()
    const mine = api.blends.find((b) => b.id === id)
    // Bob's two extra loved movies come first (loved by one), in the API's order.
    expect(within(thumbs).getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual(mine.preview.map((m) => m.title))
    expect(mine.preview.slice(0, 2).map((m) => m.title).sort()).toEqual(MOVIES.slice(10, 12).map((m) => m.title).sort())
    const more = mine.total - mine.preview.length
    if (more > 0) expect(c.getByLabelText(`${more} more ${more === 1 ? 'recommendation' : 'recommendations'}`).textContent).toBe(`+${more}`)
    else expect(c.queryByText(/^\+\d/)).toBeNull()
    expect(c.getByRole('link', { name: /^Open Blend/ }).getAttribute('href')).toBe(`#/blends/${id}`)
  })

  it('shows the same compatibility on the overview and the blend page', async () => {
    backend.seedList(alice, MANY.slice(0, 10))
    backend.seedList(bob, MANY.slice(0, 5).concat([...MANY.slice(5, 10)].reverse()))
    const id = backend.addBlend(alice, [bob])
    const { user } = await open({ ranked: 0, friends: [] })
    const meter = await screen.findByRole('meter', { name: 'Compatibility' })
    await waitFor(() => expect(meter.getAttribute('aria-valuenow')).not.toBeNull())
    const overview = meter.getAttribute('aria-valuenow')
    await user.click(screen.getByRole('link', { name: /^Open Blend/ }))
    await waitFor(() => expect(window.location.hash).toBe(`#/blends/${id}`))
    const detail = await screen.findByRole('meter', { name: 'Compatibility' })
    expect(detail.getAttribute('aria-valuenow')).toBe(overview)
  })

  it('says "Not enough shared rankings" with a neutral meter when there is no data', async () => {
    backend.addBlend(bob, [alice])
    await open({ ranked: 0, friends: [] })
    expect(await screen.findByText('Not enough shared rankings')).toBeTruthy()
    expect(screen.queryByRole('meter')).toBeNull()
  })

  it('keeps the list when previews fail, and offers a retry', async () => {
    backend.addBlend(bob, [alice])
    backend.failApi('GET /api/blends/summary', { status: 500, body: { error: 'boom' } }, { times: 2 })
    const { user } = await open({ ranked: 0, friends: [] })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain("Couldn't load compatibility and previews.")
    expect(screen.getByRole('link', { name: /^Open Blend/ })).toBeTruthy()
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Not enough shared rankings')).toBeTruthy()
  })
})

describe('invite details and the nav badge', () => {
  const badge = () => screen.getByRole('navigation', { name: 'Main' }).querySelector('.badge--count')

  it('shows the inviter, member count and expiry, and counts pending invites on the nav', async () => {
    const id = backend.addBlend(bob, [cara])
    backend.addBlendInvite(id, bob, alice)
    await open({ ranked: 0, friends: [] })
    const card = within(await screen.findByRole('region', { name: 'Invites' }))
    expect(card.getByText('bob invited you')).toBeTruthy()
    expect(card.getByText('2 of 5 people')).toBeTruthy()
    expect(card.getByText(/^Expires /)).toBeTruthy()
    await waitFor(() => expect(badge()?.textContent).toBe('1'))
    expect(badge().getAttribute('aria-label')).toBe('1 pending blend invite')
  })

  it('leaves out expired invites, and hides the badge at zero', async () => {
    const id = backend.addBlend(bob)
    backend.addBlendInvite(id, bob, alice, { expiresAt: new Date(Date.now() - 60000).toISOString() })
    await open({ ranked: 15, friends: [] })
    await screen.findByText('You need at least one friend to create a blend.')
    expect(screen.queryByRole('region', { name: 'Invites' })).toBeNull()
    expect(badge()).toBeNull()
  })
})
