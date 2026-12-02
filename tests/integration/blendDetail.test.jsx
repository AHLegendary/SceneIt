// A single blend's page: header (members, owner, open seats, compatibility),
// leaving, and the owner-only Manage group dialog.

import { beforeEach, describe, expect, it } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, launch, ready, screen, waitFor, within } from './helpers/harness.js'

let backend
let alice
let bob
let cara
let blendId

beforeEach(() => {
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  bob = backend.addUser({ username: 'bob' })
  cara = backend.addUser({ username: 'cara' })
  backend.addFriendship(alice, bob)
  backend.addFriendship(alice, cara)
  blendId = backend.addBlend(alice, [bob])
})

async function openBlend(as = alice, id = blendId) {
  const app = await launch({ backend, as, hash: `#/blends/${id}` })
  await ready({ loggedIn: true })
  return app
}
const header = async () => within((await screen.findByRole('heading', { level: 1 })).closest('header'))
async function openManage(user) {
  await user.click(await screen.findByRole('button', { name: 'Manage group' }))
  return within(screen.getByRole('dialog', { name: 'Manage group' }))
}

describe('header', () => {
  it('names the members, the owner and the open seats, never "+N people"', async () => {
    await openBlend()
    const h = await header()
    expect(h.getByRole('heading', { level: 1 }).textContent).toBe('Alice_99, bob')
    expect(h.getByText('2 of 5 people')).toBeTruthy()
    expect(h.getByText('Owner: Alice_99')).toBeTruthy()
    expect(h.getByRole('list', { name: 'Members: Alice_99, bob. 3 open seats' })).toBeTruthy()
    expect(h.queryByText(/^\+\d/)).toBeNull()
  })

  it.each([2, 3, 4, 5])('shows %i members and the rest as open seats', async (n) => {
    const extra = ['d', 'e', 'f'].slice(0, n - 2).map((username) => backend.addUser({ username }))
    for (const u of extra) backend.blend_members.push({ blend_id: blendId, user_id: u.id, joined_at: backend.now() })
    await openBlend()
    const h = await header()
    expect(h.getByText(`${n} of 5 people`)).toBeTruthy()
    const list = h.getByRole('list', { name: /^Members: / })
    expect(within(list).getAllByRole('listitem')).toHaveLength(n)
    expect(list.querySelectorAll('.mb-avatar--seat')).toHaveLength(5 - n)
    if (n === 5) expect(list.getAttribute('aria-label')).not.toMatch(/open seat/)
  })

  it('uses the name the owner gave the blend', async () => {
    backend.blends[0].name = 'Friday Movie Crew'
    await openBlend(bob)
    expect((await screen.findByRole('heading', { level: 1, name: 'Friday Movie Crew' }))).toBeTruthy()
  })

  it('shows a neutral meter, not 0%, when there is not enough shared ranking data', async () => {
    await openBlend()
    const h = await header()
    await waitFor(() => expect(h.getByText('Not enough shared rankings')).toBeTruthy())
    expect(h.queryByRole('meter')).toBeNull()
    expect(h.queryByText(/\d+%/)).toBeNull()
  })

  it('shows the computed compatibility and explains it', async () => {
    const ids = MOVIES.slice(0, 10).map((m) => m.id)
    backend.seedList(alice, ids)
    backend.seedList(bob, ids)
    const { user } = await openBlend()
    const meter = await screen.findByRole('meter', { name: 'Compatibility' })
    expect(meter.getAttribute('aria-valuenow')).toBe('100')
    await user.click(screen.getByRole('button', { name: 'How compatibility works' }))
    const note = screen.getByRole('note')
    expect(note.textContent).toMatch(/70%/)
    expect(note.textContent).toMatch(/not a promise/)
    expect(note.textContent).toMatch(/1 member pair/)
  })
})

describe('owner controls', () => {
  it('shows Manage group directly under Leave blend for the owner only', async () => {
    await openBlend()
    const actions = (await screen.findByRole('button', { name: 'Leave blend' })).parentElement
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Leave blend', 'Manage group'])
  })

  it('hides Manage group from a member who is not the owner', async () => {
    await openBlend(bob)
    await screen.findByRole('button', { name: 'Leave blend' })
    expect(screen.queryByRole('button', { name: 'Manage group' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists members with the owner marked, and closes on Escape', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    const members = within(dialog.getByRole('region', { name: 'Members' }))
    expect(members.getAllByRole('listitem')).toHaveLength(2)
    expect(members.getByText('Owner')).toBeTruthy()
    expect(members.queryByRole('button', { name: 'Remove Alice_99' })).toBeNull()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Manage group' })).toBeNull()
  })

  it('renames the blend, and blank goes back to the members\' names', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    const input = dialog.getByLabelText('Group name')
    await user.type(input, '  Friday   Movie Crew ')
    await user.click(dialog.getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(backend.blends[0].name).toBe('Friday Movie Crew'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Friday Movie Crew' })).toBeTruthy()

    await user.clear(input)
    await user.click(dialog.getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(backend.blends[0].name).toBeNull())
    expect(await screen.findByRole('heading', { level: 1, name: 'Alice_99, bob' })).toBeTruthy()
  })

  it('allows a 40-emoji name and refuses one with nothing visible', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    const input = dialog.getByLabelText('Group name')
    await user.click(input)
    await user.paste('\u200B')
    expect(dialog.getByText('Use at least one visible character, or leave it blank.')).toBeTruthy()
    expect(dialog.getByRole('button', { name: 'Save name' }).disabled).toBe(true)
    await user.clear(input)
    await user.paste('🎬'.repeat(40))
    await user.click(dialog.getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(backend.blends[0].name).toBe('🎬'.repeat(40)))
  })

  it('makes Leave blend and Manage group one column of equal width', async () => {
    await openBlend()
    const actions = (await screen.findByRole('button', { name: 'Manage group' })).parentElement
    expect(actions.classList.contains('mb-hero__actions')).toBe(true)
  })

  it('removes a member only after confirming', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    await user.click(dialog.getByRole('button', { name: 'Remove bob' }))
    const confirm = within(screen.getByRole('alertdialog', { name: 'Remove bob?' }))
    await user.click(confirm.getByRole('button', { name: 'Keep them' }))
    expect(backend.isBlendMember(bob.id, blendId)).toBe(true)

    await user.click(dialog.getByRole('button', { name: 'Remove bob' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(backend.isBlendMember(bob.id, blendId)).toBe(false))
    expect(await screen.findByText('1 of 5 people')).toBeTruthy()
  })

  it('invites a friend who is not in the blend, shows them as Invited, and cancels after confirming', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    await user.click(dialog.getByRole('button', { name: 'Invite a friend' }))
    const form = screen.getByRole('heading', { name: 'Invite a friend' }).closest('form')
    expect(within(form).queryByRole('checkbox', { name: /bob/ })).toBeNull()
    await user.click(within(form).getByRole('checkbox', { name: /cara/ }))
    await user.click(within(form).getByRole('button', { name: 'Send invite' }))

    const invites = within(dialog.getByRole('region', { name: 'Invites' }))
    await waitFor(() => expect(invites.getByText(/^Invited/)).toBeTruthy())
    expect(backend.blend_invites).toEqual([expect.objectContaining({ invitee_id: cara.id, status: 'pending' })])

    await user.click(invites.getByRole('button', { name: 'Cancel invite to cara' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel invite' }))
    await waitFor(() => expect(backend.blend_invites[0].status).toBe('cancelled'))
    await waitFor(() => expect(invites.getByText('Cancelled')).toBeTruthy())
    expect(invites.getByRole('button', { name: 'Invite cara again' })).toBeTruthy()
  })

  it('shows an expired invite and lets the owner invite again', async () => {
    backend.addBlendInvite(blendId, alice, cara, { expiresAt: new Date(Date.now() - 1000).toISOString() })
    const { user } = await openBlend()
    const dialog = await openManage(user)
    const invites = within(dialog.getByRole('region', { name: 'Invites' }))
    expect(invites.getByText('Expired')).toBeTruthy()
    await user.click(invites.getByRole('button', { name: 'Invite cara again' }))
    await waitFor(() => expect(backend.blend_invites.map((i) => i.status).sort()).toEqual(['expired', 'pending']))
  })

  it('keeps the invite form and offers a retry when sending fails', async () => {
    backend.failRpc('invite_to_blend', 'boom', { times: 1 })
    const { user } = await openBlend()
    const dialog = await openManage(user)
    await user.click(dialog.getByRole('button', { name: 'Invite a friend' }))
    await user.click(screen.getByRole('checkbox', { name: /cara/ }))
    await user.click(screen.getByRole('button', { name: 'Send invite' }))

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't send that invite")
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(backend.blend_invites).toHaveLength(1))
  })

  it('says the blend is full instead of offering invites (five-person cap)', async () => {
    const extra = ['d', 'e', 'f'].map((n) => backend.addUser({ username: n }))
    for (const u of extra) backend.blend_members.push({ blend_id: blendId, user_id: u.id, joined_at: backend.now() })
    const { user } = await openBlend()
    const dialog = await openManage(user)
    expect(dialog.getByText(/This blend is full/)).toBeTruthy()
    expect(dialog.queryByRole('button', { name: 'Invite a friend' })).toBeNull()
  })

  it('the server refuses owner actions from anyone else', async () => {
    await openBlend(bob)
    const { supabase } = await import('../../src/lib/supabase.js')
    const rename = await supabase.rpc('rename_blend', { p_blend_id: blendId, p_name: 'Mine now' })
    expect(rename.error?.message).toBe('not_blend_owner')
    const remove = await supabase.rpc('remove_blend_member', { p_blend_id: blendId, p_user_id: alice.id })
    expect(remove.error?.message).toBe('not_blend_owner')
    expect(backend.blends[0].name).toBeNull()
    expect(backend.isBlendMember(alice.id, blendId)).toBe(true)
  })

  it('sends the owner back with a notice when the blend vanished meanwhile', async () => {
    const { user } = await openBlend()
    const dialog = await openManage(user)
    backend.blends = []
    backend.blend_members = []
    await user.click(dialog.getByRole('button', { name: 'Remove bob' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(window.location.hash).toBe('#/blends'))
    expect(await screen.findByText('That blend no longer exists.')).toBeTruthy()
  })
})

describe('leaving', () => {
  it('asks first; Stay cancels', async () => {
    const { user } = await openBlend(bob)
    await user.click(await screen.findByRole('button', { name: 'Leave blend' }))
    await user.click(screen.getByRole('button', { name: 'Stay' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(backend.isBlendMember(bob.id, blendId)).toBe(true)
  })

  it('removes a member, who lands back on Movie Blend', async () => {
    const { user } = await openBlend(bob)
    await user.click(await screen.findByRole('button', { name: 'Leave blend' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave blend' }))
    await waitFor(() => expect(backend.isBlendMember(bob.id, blendId)).toBe(false))
    await waitFor(() => expect(window.location.hash).toBe('#/blends'))
  })

  it('warns that the owner leaving disbands the blend for everyone', async () => {
    const { user } = await openBlend()
    await user.click(await screen.findByRole('button', { name: 'Leave blend' }))
    const confirm = within(screen.getByRole('alertdialog', { name: 'Disband Alice_99, bob?' }))
    expect(confirm.getByText(/Leaving disbands it for everyone/)).toBeTruthy()
    await user.click(confirm.getByRole('button', { name: 'Disband blend' }))
    await waitFor(() => expect(backend.blends).toHaveLength(0))
  })

  it('offers a retry on a connection failure', async () => {
    backend.failRpc('leave_blend', 'boom', { times: 1 })
    const { user } = await openBlend(bob)
    await user.click(await screen.findByRole('button', { name: 'Leave blend' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave blend' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain("Couldn't leave the blend")
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(backend.isBlendMember(bob.id, blendId)).toBe(false))
  })
})

describe('load failures', () => {
  it('shows an error with Try again when the blend will not load', async () => {
    backend.failRpc('get_blend_members', 'boom', { times: 1 })
    const { user } = await openBlend()
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load this blend")
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Leave blend' })).toBeTruthy()
  })

  it('sends you back with a notice when the blend is gone', async () => {
    await openBlend(alice, 'no-such-blend')
    await waitFor(() => expect(window.location.hash).toBe('#/blends'))
    expect(await screen.findByText('That blend no longer exists.')).toBeTruthy()
  })

  it('sends a removed member back with a notice', async () => {
    backend.blend_members = backend.blend_members.filter((m) => m.user_id !== bob.id)
    await openBlend(bob)
    await waitFor(() => expect(window.location.hash).toBe('#/blends'))
    expect(await screen.findByText('That blend no longer exists.')).toBeTruthy()
  })
})
