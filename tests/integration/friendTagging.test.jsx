import { fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, launch, ready, screen, waitFor, within } from './helpers/harness.js'

// Friend tagging end to end: @mention autocomplete in the review step and in
// comments, the separate "Watched with" field, the links in posts, and the
// 'mention' / 'watched_with' notifications. The fake backend ports
// 20261202020000_friend_tagging.sql (mentions are made by the database from
// the saved text; watched-with through set_watched_with).

const [A, B] = MOVIES.slice(0, 2)
const DUNE = MOVIES.find((m) => m.id === 'dune-part-two-2024')
const NOT_FRIENDS = 'You can only tag friends. Someone you picked is no longer your friend.'
const WATCHED_WITH_SAVE_ERROR = "Couldn't save who you watched this with. Check your connection and try again."
const SAVE_REVIEW_ERROR = "Couldn't save your review. Check your connection and try again."

let backend
let alice // the one tagging
let nina // accepted friend
let arni // accepted friend (alice asked)
let pat // pending request: not a friend yet
let zed // stranger

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  backend = new FakeBackend()
  alice = backend.addUser({ username: 'Alice_99' })
  nina = backend.addUser({ username: 'nina' })
  arni = backend.addUser({ username: 'arni' })
  pat = backend.addUser({ username: 'pat' })
  zed = backend.addUser({ username: 'zed' })
  backend.addFriendship(nina, alice)
  backend.addFriendship(alice, arni)
  backend.addFriendship(alice, pat, 'pending')
})

async function open(hash = '#/my-list', as = alice) {
  const app = await launch({ backend, as, hash })
  await ready({ loggedIn: Boolean(as) })
  return app
}

async function rankMovie(user, movie) {
  backend.tmdbKnows(movie.id)
  await user.click(await screen.findByRole('button', { name: /^Rank a movie$/ }))
  const dialog = await screen.findByRole('dialog', { name: 'Rank a movie' })
  await user.type(within(dialog).getByRole('searchbox', { name: 'Search movies' }), movie.title)
  await user.click(await within(dialog).findByRole('button', { name: `Rank ${movie.title}` }))
  await user.click(screen.getByRole('button', { name: /^Loved it/ }))
  await screen.findByRole('heading', { name: `Add a review of ${movie.title}?` })
}

const reviewBox = (movie = A) => screen.findByRole('combobox', { name: `Your review of ${movie.title}` })
const withBox = () => screen.getByRole('combobox', { name: /Watched with/ })
const options = () => screen.queryAllByRole('option').map((o) => o.querySelector('.mention-pop__name').textContent)
const tmdb = (movie) => movie.tmdb_id
const mentionsOf = (user) => backend.mentions.filter((m) => m.author_id === user.id).map((m) => backend.profileOf({ id: m.mentioned_id })?.username ?? m.handle)
const notes = (user, type) => backend.notifications.filter((n) => n.recipient_id === user.id && (!type || n.type === type))

describe('@mention autocomplete in the review step', () => {
  it('suggests only accepted friends (not pending, strangers or yourself)', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), 'Saw it with @')
    await screen.findByRole('listbox', { name: 'Friends to tag' })
    expect(options()).toEqual(['arni', 'nina'])
    expect(screen.getAllByText(/· Friend$/)).toHaveLength(2)
  })

  it('filters as you type and says when nothing matches', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    const box = await reviewBox()
    await user.type(box, '@ni')
    await waitFor(() => expect(options()).toEqual(['nina', 'arni'])) // starts with, then contains
    await user.type(box, 'n')
    await waitFor(() => expect(options()).toEqual(['nina']))
    await user.type(box, 'qq')
    await waitFor(() => expect(document.querySelector('.mention-pop__note')?.textContent).toBe('No friends match @ninqq'))
  })

  it('arrows move, Enter inserts @username, the text stays plain', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    const box = await reviewBox()
    await user.type(box, 'With @')
    await screen.findByRole('listbox')
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('nina')
    expect(box.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { selected: true }).id)
    await user.keyboard('{ArrowDown}') // wraps
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('arni')
    await user.keyboard('{ArrowUp}{Enter}')
    expect(box.value).toBe('With @nina ')
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.type(box, 'and @ar{Tab}')
    expect(box.value).toBe('With @nina and @arni ')
  })

  it('a click picks a friend', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    const box = await reviewBox()
    await user.type(box, '@')
    await user.click(await screen.findByRole('option', { name: /arni/ }))
    expect(box.value).toBe('@arni ')
  })

  it('Escape closes only the list, not the ranking dialog', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), '@n')
    await screen.findByRole('listbox')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('heading', { name: `Add a review of ${A.title}?` })).toBeTruthy()
    await user.keyboard('{Escape}') // a second Escape is the dialog's again
    await waitFor(() => expect(screen.queryByRole('heading', { name: `Add a review of ${A.title}?` })).toBeNull())
    expect(backend.listOf(alice)).toEqual([[A.id]]) // the ranking was saved before
  })

  it('shows a loading note while your friends load', async () => {
    const gate = backend.hold('rpc:get_friendships')
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), '@')
    await waitFor(() => expect(document.querySelector('.mention-pop__note')?.textContent).toBe('Loading friends…'))
    gate.release()
    await waitFor(() => expect(options()).toEqual(['arni', 'nina']))
  })

  it('with no friends it says how to get some', async () => {
    const lone = backend.addUser({ username: 'lone' })
    const { user } = await open('#/my-list', lone)
    await rankMovie(user, A)
    await user.type(await reviewBox(), '@')
    await waitFor(() => expect(document.querySelector('.mention-pop__note')?.textContent).toBe('Add friends to tag them.'))
  })

  it('Finish saves plain text; the database stores mentions of friends only and notifies them once', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    fireEvent.change(await reviewBox(), { target: { value: 'With @nina, @zed, @pat and @Alice_99 <script>x</script>' } })
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })

    expect(backend.reviews[0].body).toBe('With @nina, @zed, @pat and @Alice_99 <script>x</script>')
    expect(mentionsOf(alice)).toEqual(['nina'])
    expect(notes(nina, 'mention')).toHaveLength(1)
    expect(notes(zed)).toHaveLength(0)
    expect(notes(pat, 'mention')).toHaveLength(0)
    expect(notes(alice, 'mention')).toHaveLength(0)
  })
})

describe('Watched with', () => {
  it('saves only tags when the review is left empty, and the ranking stays', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    await user.click(withBox())
    await user.type(withBox(), 'ni{Enter}')
    expect(screen.getByRole('button', { name: 'Remove nina' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })

    expect(backend.reviews).toEqual([])
    expect(backend.watched_with).toMatchObject([{ user_id: alice.id, movie_id: tmdb(A), friend_id: nina.id }])
    expect(notes(nina, 'watched_with')).toHaveLength(1)
    expect(backend.listOf(alice)).toEqual([[A.id]])
  })

  it('is separate from text mentions: mentioning someone does not tag them as watched-with', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    fireEvent.change(await reviewBox(), { target: { value: 'Thinking of @arni' } })
    await user.click(withBox())
    await user.type(withBox(), 'nina{Enter}')
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })
    expect(mentionsOf(alice)).toEqual(['arni'])
    expect(backend.watched_with.map((w) => w.friend_id)).toEqual([nina.id])
  })

  it('Skip saves neither the review nor the tags', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), 'Hmm @nina')
    await user.click(withBox())
    await user.type(withBox(), 'ar{Enter}')
    await user.click(screen.getByRole('button', { name: 'Skip' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })
    expect(backend.reviews).toEqual([])
    expect(backend.watched_with).toEqual([])
    expect(backend.notifications.filter((n) => n.type === 'mention' || n.type === 'watched_with')).toEqual([])
  })

  it('a failed tag save keeps the step open with the review saved once; retry finishes', async () => {
    backend.failRpc('set_watched_with', 'boom', { times: 1 })
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), 'Great')
    await user.click(withBox())
    await user.type(withBox(), 'ni{Enter}')
    await user.click(screen.getByRole('button', { name: 'Finish' }))

    expect(await screen.findByText(WATCHED_WITH_SAVE_ERROR)).toBeTruthy()
    expect(backend.listOf(alice)).toEqual([[A.id]])
    expect(backend.reviews).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Remove nina' })).toBeTruthy() // nothing lost

    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })
    expect(backend.callsTo('from:reviews:update')).toHaveLength(1) // the first save's update attempt only
    expect(backend.callsTo('from:reviews:insert')).toHaveLength(1)
    expect(backend.watched_with).toHaveLength(1)
  })

  it('a failed review save saves no tags and keeps everything typed', async () => {
    backend.failQuery('reviews', 'insert', 'boom', { times: 1 })
    const { user } = await open()
    await rankMovie(user, A)
    await user.type(await reviewBox(), 'Great')
    await user.click(withBox())
    await user.type(withBox(), 'ni{Enter}')
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(await screen.findByText(SAVE_REVIEW_ERROR)).toBeTruthy()
    expect(backend.watched_with).toEqual([])
    expect((await reviewBox()).value).toBe('Great')
    expect(backend.listOf(alice)).toEqual([[A.id]])
  })

  it('the server refuses someone who is no longer a friend', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    await user.click(withBox())
    await user.type(withBox(), 'ni{Enter}')
    backend.friendships = backend.friendships.filter((f) => f.requester_id !== nina.id) // unfriended meanwhile
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(await screen.findByText(NOT_FRIENDS)).toBeTruthy()
    expect(backend.watched_with).toEqual([])
  })

  it('a rerank fills in the tags and review; finishing unchanged adds nothing and notifies nobody again', async () => {
    backend.seedList(alice, [A.id, B.id])
    backend.addReview(alice, A.id, { body: 'With @nina' })
    backend.setWatchedWith(alice.id, tmdb(A), [arni.id])
    const before = backend.notifications.length
    const { user } = await open()
    await user.click(await screen.findByRole('button', { name: `Rerank ${A.title}` }))
    await user.click(screen.getByRole('button', { name: /^Loved it/ }))
    await user.click(await screen.findByRole('button', { name: `I liked ${A.title} more` }))
    await screen.findByRole('heading', { name: `Add a review of ${A.title}?` })
    expect(await screen.findByRole('button', { name: 'Remove arni' })).toBeTruthy()
    await waitFor(async () => expect((await reviewBox()).value).toBe('With @nina'))

    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })
    expect(backend.watched_with).toHaveLength(1)
    expect(backend.mentions).toHaveLength(1)
    expect(backend.notifications.length).toBe(before)
    expect(backend.callsTo('rpc:set_watched_with')).toHaveLength(0) // unchanged: not saved again
  })

  it('removing a chip untags them; unranking the movie removes the tags', async () => {
    backend.seedList(alice, [A.id, B.id])
    backend.setWatchedWith(alice.id, tmdb(A), [arni.id, nina.id])
    const { user } = await open()
    await user.click(await screen.findByRole('button', { name: `Rerank ${A.title}` }))
    await user.click(screen.getByRole('button', { name: /^Loved it/ }))
    await user.click(await screen.findByRole('button', { name: `I liked ${A.title} more` }))
    await user.click(await screen.findByRole('button', { name: 'Remove arni' }))
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: /^(Done|Rank another)$/ })
    expect(backend.watched_with.map((w) => w.friend_id)).toEqual([nina.id])

    backend.removeRanking(alice.id, tmdb(A))
    expect(backend.watched_with).toEqual([])
  })
})

describe('mention links in posts', () => {
  let review
  beforeEach(() => {
    backend.seedList(alice, [DUNE.id])
    review = backend.addReview(alice, DUNE.id, { body: 'With @nina and @zed. <img src=x onerror=alert(1)>' })
  })

  it('links friends that were tagged, leaves other @words and HTML as text', async () => {
    await open(`#/u/Alice_99/review/${review.id}`, zed)
    const link = await screen.findByRole('link', { name: '@nina' })
    expect(link.getAttribute('href')).toBe('#/u/nina')
    expect(link.className).toBe('mention')
    expect(screen.queryByRole('link', { name: '@zed' })).toBeNull()
    expect(document.querySelector('.rcard__text img')).toBeNull()
    expect(document.querySelector('.rcard__text').textContent).toBe('With @nina and @zed. <img src=x onerror=alert(1)>')
  })

  it('a renamed friend still links from the old text, to their new name', async () => {
    backend.profiles.find((p) => p.id === nina.id).username = 'nina_new'
    await open(`#/u/Alice_99/review/${review.id}`, zed)
    const link = await screen.findByRole('link', { name: '@nina' })
    expect(link.getAttribute('href')).toBe('#/u/nina_new')
  })

  it('does not ask for mentions of text without an @', async () => {
    const other = backend.addReview(nina, DUNE.id, { body: 'No tags here.' })
    backend.seedList(nina, [DUNE.id])
    await open(`#/u/nina/review/${other.id}`, zed)
    await screen.findByText('No tags here.')
    expect(backend.callsTo('rpc:get_mentions')).toHaveLength(0)
  })

  it('a hidden review shows no links to others and its notification leaves the bell', async () => {
    backend.reviews.find((r) => r.id === review.id).hidden_at = new Date().toISOString()
    expect(backend.getMentions(zed.id, [review.id], [])).toEqual([])
    expect(backend.getMentions(null, [review.id], [])).toEqual([])
    expect(backend.getMentions(alice.id, [review.id], [])).toHaveLength(1) // the author still sees it
    expect(backend.getNotifications(nina.id).filter((n) => n.type === 'mention')).toEqual([])
  })

  it('a private author\'s mentions are not readable by strangers', async () => {
    backend.profiles.find((p) => p.id === alice.id).is_public = false
    expect(backend.getMentions(zed.id, [review.id], [])).toEqual([])
    expect(backend.getMentions(nina.id, [review.id], [])).toHaveLength(1)
  })

  it('nobody can write mentions or watched-with rows directly', async () => {
    await open('#/home', zed)
    const { supabase } = await import('../../src/lib/supabase.js')
    const insert = await supabase.from('mentions').insert({ author_id: zed.id, mentioned_id: nina.id, review_id: review.id, handle: 'nina' })
    expect(insert.error?.message).toMatch(/permission denied/)
    const tag = await supabase.from('watched_with').insert({ user_id: zed.id, movie_id: tmdb(DUNE), friend_id: nina.id })
    expect(tag.error?.message).toMatch(/permission denied/)
    const forged = await supabase.rpc('set_watched_with', { p_movie_id: tmdb(DUNE), p_user_ids: [nina.id] })
    expect(forged.error?.message).toBe('not_ranked')
    expect(backend.mentions).toHaveLength(1)
  })
})

describe('mentions in comments and replies', () => {
  let review
  beforeEach(() => {
    backend.seedList(nina, [DUNE.id])
    review = backend.addReview(nina, DUNE.id, { body: 'Loved it.' })
  })

  it('the comment box has the autocomplete and the posted comment links the friend', async () => {
    const { user } = await open(`#/u/nina/review/${review.id}`)
    const box = await screen.findByRole('combobox', { name: 'Add a comment' })
    await user.type(box, 'Same, ask @ar')
    await waitFor(() => expect(options()).toEqual(['arni']))
    await user.keyboard('{Enter}')
    expect(box.value).toBe('Same, ask @arni ')
    await user.click(screen.getByRole('button', { name: 'Comment' }))
    const comment = await screen.findByRole('article', { name: 'Comment by Alice_99' })
    expect(await within(comment).findByRole('link', { name: '@arni' })).toBeTruthy()
    expect(notes(arni, 'mention')).toHaveLength(1)
    expect(notes(nina, 'comment')).toHaveLength(1) // the existing comment notification still works
  })

  it('mentioning the review author in a comment notifies them once (as a comment)', async () => {
    const { user } = await open(`#/u/nina/review/${review.id}`)
    fireEvent.change(await screen.findByRole('combobox', { name: 'Add a comment' }), { target: { value: 'Right, @nina?' } })
    await user.click(screen.getByRole('button', { name: 'Comment' }))
    await screen.findByRole('article', { name: 'Comment by Alice_99' })
    expect(notes(nina).map((n) => n.type)).toEqual(['comment'])
  })

  it('a reply that mentions the person replied to notifies them once; replies stay one level', async () => {
    const top = backend.addComment(arni, review, { body: 'Top comment' })
    const { user } = await open(`#/u/nina/review/${review.id}`)
    await user.click(await screen.findByRole('button', { name: 'Reply to arni' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Reply to arni' }), { target: { value: '@arni agreed' } })
    await user.click(screen.getByRole('button', { name: 'Reply' }))
    await waitFor(() => expect(backend.review_comments.filter((c) => c.parent_id === top.id)).toHaveLength(1))
    expect(notes(arni).map((n) => n.type)).toEqual(['reply'])
    const replies = await screen.findByRole('list', { name: 'Replies to arni' })
    expect(within(replies).queryByRole('button', { name: /^Reply to/ })).toBeNull()
  })

  it('existing replies without mentions show exactly as before', async () => {
    const top = backend.addComment(arni, review, { body: 'Top comment' })
    backend.addComment(zed, review, { body: 'A reply, no tags.', parentId: top.id })
    await open(`#/u/nina/review/${review.id}`)
    const reply = await screen.findByRole('article', { name: 'Comment by zed' })
    expect(within(reply).getByText('A reply, no tags.').tagName).toBe('P')
    expect(within(reply).queryAllByRole('link').map((l) => l.textContent)).toEqual(['zed'])
  })

  it('editing a comment reconciles: removed @name untags, added one tags, unchanged adds nothing', async () => {
    const mine = backend.addComment(alice, review, { body: 'with @arni' })
    expect(notes(arni, 'mention')).toHaveLength(1)
    const { user } = await open(`#/u/nina/review/${review.id}`)
    const article = await screen.findByRole('article', { name: 'Comment by Alice_99' })
    await within(article).findByRole('link', { name: '@arni' })

    await user.click(within(article).getByRole('button', { name: 'Edit comment by Alice_99' }))
    const edit = screen.getByRole('combobox', { name: 'Edit your comment' })
    fireEvent.change(edit, { target: { value: 'with nobody' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(within(article).queryByRole('link', { name: '@arni' })).toBeNull())
    expect(backend.mentions.filter((m) => m.comment_id === mine.id)).toEqual([])
    expect(backend.getNotifications(arni.id).filter((n) => n.type === 'mention')).toEqual([]) // gone from the bell

    backend.review_comments.find((c) => c.id === mine.id).body = 'with @arni'
    backend.syncMentions('review_comments', backend.review_comments.find((c) => c.id === mine.id))
    expect(notes(arni, 'mention')).toHaveLength(1) // re-tagging never notifies twice
  })

  it('deleting a comment removes its mentions and the notification', async () => {
    const mine = backend.addComment(alice, review, { body: 'with @arni' })
    const { user } = await open(`#/u/nina/review/${review.id}`)
    const article = await screen.findByRole('article', { name: 'Comment by Alice_99' })
    await user.click(within(article).getByRole('button', { name: 'Delete comment by Alice_99' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(backend.review_comments.some((c) => c.id === mine.id)).toBe(false))
    expect(backend.mentions).toEqual([])
    expect(backend.getNotifications(arni.id).filter((n) => n.type === 'mention')).toEqual([])
  })

  it('the tagged person can remove themselves; later edits do not tag them again', async () => {
    const mine = backend.addComment(alice, review, { body: 'with @arni' })
    expect(backend.removeMyMention(arni.id, review.id, mine.id)).toBe(true)
    expect(backend.getMentions(zed.id, [], [mine.id])).toEqual([])
    backend.syncMentions('review_comments', { ...mine, body: 'with @arni!' })
    expect(backend.getMentions(zed.id, [], [mine.id])).toEqual([])
  })
})

describe('fixes from independent QA', () => {
  let review
  beforeEach(() => {
    backend.seedList(alice, [DUNE.id])
    review = backend.addReview(alice, DUNE.id, { body: 'With @nina' })
  })
  const bellRows = () => [...document.querySelectorAll('.notif__row')]
  const openBell = async (user) => {
    await user.click(screen.getByRole('button', { name: /^Notifications/ }))
    return within(await screen.findByRole('region', { name: 'Notifications' }))
  }

  it('removing yourself sticks when the author edits the @name out and back in', async () => {
    const n = notes(nina, 'mention')[0]
    expect(backend.setTagRemoved(nina.id, n.id, true)).toBe(true)
    const row = backend.reviews.find((r) => r.id === review.id)
    row.body = 'With nobody'
    backend.syncMentions('reviews', row)
    row.body = 'With @nina again'
    backend.syncMentions('reviews', row)
    expect(backend.mentions).toMatchObject([{ mentioned_id: nina.id }])
    expect(backend.mentions[0].removed_at).not.toBeNull()
    expect(notes(nina, 'mention')).toHaveLength(1) // no new notification
    expect(backend.getNotifications(nina.id).filter((x) => x.type === 'mention')).toEqual([])
    expect(backend.getMentions(zed.id, [review.id], [])).toEqual([])
  })

  it('unfriending stops the link and the notification, like watched-with; re-friending restores them', async () => {
    backend.friendships = backend.friendships.filter((f) => f.requester_id !== nina.id)
    expect(backend.getMentions(zed.id, [review.id], [])).toEqual([])
    expect(backend.getNotifications(nina.id).filter((x) => x.type === 'mention')).toEqual([])
    await open(`#/u/Alice_99/review/${review.id}`, zed)
    await screen.findByText('With @nina')
    expect(screen.queryByRole('link', { name: '@nina' })).toBeNull()
    backend.addFriendship(nina, alice)
    expect(backend.getMentions(zed.id, [review.id], [])).toHaveLength(1)
  })

  it('the tagged person reads their mention row directly only while the post is visible', async () => {
    await open('#/home', nina)
    const { supabase } = await import('../../src/lib/supabase.js')
    expect((await supabase.from('mentions').select('*')).data).toHaveLength(1)
    backend.reviews.find((r) => r.id === review.id).hidden_at = new Date().toISOString()
    expect((await supabase.from('mentions').select('*')).data).toEqual([])
  })

  it('"Remove tag" in the bell takes you off the review, with Undo', async () => {
    const { user } = await open('#/home', nina)
    const panel = await openBell(user)
    await user.click(panel.getByRole('button', { name: 'Remove my tag from this review' }))
    expect(await panel.findByText('You removed your tag.')).toBeTruthy()
    expect(backend.mentions[0].removed_at).not.toBeNull()
    expect(backend.getMentions(zed.id, [review.id], [])).toEqual([])

    await user.click(panel.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(backend.mentions[0].removed_at).toBeNull())
    expect(bellRows().some((r) => r.textContent.includes('mentioned you in a review'))).toBe(true)
  })

  it('"Remove tag" works for watched-with too, and nobody else can use it', async () => {
    backend.setWatchedWith(alice.id, tmdb(DUNE), [nina.id])
    const n = notes(nina, 'watched_with')[0]
    expect(backend.setTagRemoved(zed.id, n.id, true)).toBe(false)
    const { user } = await open('#/home', nina)
    const panel = await openBell(user)
    await user.click(panel.getByRole('button', { name: 'Remove my watched-with tag from Alice_99' }))
    await panel.findByText('You removed your tag.')
    expect(backend.watched_with[0].removed_at).not.toBeNull()
    expect(backend.watchedWithOf(alice.id, tmdb(DUNE))).toEqual([])
  })

})

describe('accessibility', () => {
  it('the review box is an ARIA combobox that says when its list is open', async () => {
    const { user } = await open()
    await rankMovie(user, A)
    const box = await reviewBox()
    expect(box.getAttribute('role')).toBe('combobox')
    expect(box.getAttribute('aria-expanded')).toBe('false')
    const listId = box.getAttribute('aria-controls')
    expect(document.getElementById(listId)?.getAttribute('role')).toBe('listbox')
    await user.type(box, '@')
    await screen.findByRole('listbox', { name: 'Friends to tag' })
    expect(box.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('listbox', { name: 'Friends to tag' }).id).toBe(listId)
    expect(withBox().getAttribute('role')).toBe('combobox')
  })
})
