// The fake backend stands in for Supabase in every other integration test, so
// these pin it to what the migrations in supabase/migrations say. If you change
// a SQL function or policy, change the fake and these tests with it.
import { describe, expect, it, beforeEach, vi } from 'vitest'
import MOVIES from '../../src/data/movies.json'
import { FakeBackend, OMDB_KEY, PUBLISHABLE_KEY, RATE_LIMITS, REPORT_COOLDOWN_MS, SERVICE_KEY, SUPABASE_URL, TMDB_TOKEN } from './helpers/fakeBackend.js'

let b
let alice
let bob
let cara

// A client logged in as `user`, like the browser's (separate from the app's).
async function clientFor(user) {
  const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password })
  expect(error).toBeNull()
  return client
}

const tmdb = (id) => b.catalog(id).tmdb_id
const save = (client, id, category, position, tied = false) =>
  client.rpc('save_ranking', { p_movie_id: tmdb(id), p_category: category, p_position: position, p_tied: tied })

beforeEach(() => {
  b = new FakeBackend()
  alice = b.addUser({ username: 'alice' })
  bob = b.addUser({ username: 'bob' })
  cara = b.addUser({ username: 'cara', is_public: false })
})

describe('save_ranking', () => {
  it('puts the first movie at position 0', async () => {
    const client = await clientFor(alice)
    expect((await save(client, 'inception-2010', 'loved', 0)).error).toBeNull()
    expect(b.listOf(alice)).toEqual([['inception-2010']])
  })

  it('inserts above existing movies and shifts the rest down', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    await save(client, 'interstellar-2014', 'loved', 0)
    expect(b.listOf(alice)).toEqual([['interstellar-2014'], ['inception-2010']])
  })

  it('keeps categories in order: loved, then okay, then meh', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'meh', 0)
    await save(client, 'interstellar-2014', 'loved', 0)
    await save(client, 'the-dark-knight-2008', 'okay', 0)
    expect(b.listOf(alice)).toEqual([['interstellar-2014'], ['the-dark-knight-2008'], ['inception-2010']])
    expect(b.rankingOf(alice, tmdb('the-dark-knight-2008')).category).toBe('okay')
  })

  it('treats the position as relative to the category and clamps it to the end', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    await save(client, 'interstellar-2014', 'loved', 99)
    expect(b.listOf(alice)).toEqual([['inception-2010'], ['interstellar-2014']])
  })

  it('ties a movie with the one already at that position', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    await save(client, 'interstellar-2014', 'loved', 0, true)
    expect(b.listOf(alice)).toHaveLength(1)
    expect(b.listOf(alice)[0].sort()).toEqual(['inception-2010', 'interstellar-2014'])
  })

  it('moves an already ranked movie and closes the gap it left', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    await save(client, 'interstellar-2014', 'loved', 1)
    await save(client, 'the-dark-knight-2008', 'loved', 2)
    await save(client, 'inception-2010', 'loved', 2)
    expect(b.listOf(alice)).toEqual([['interstellar-2014'], ['the-dark-knight-2008'], ['inception-2010']])
  })

  it('moves a movie between categories', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    await save(client, 'interstellar-2014', 'loved', 1)
    await save(client, 'inception-2010', 'meh', 0)
    expect(b.listOf(alice)).toEqual([['interstellar-2014'], ['inception-2010']])
    expect(b.rankingOf(alice, tmdb('inception-2010')).category).toBe('meh')
  })

  it('keeps the original created_at when a movie is re-ranked', async () => {
    const client = await clientFor(alice)
    await save(client, 'inception-2010', 'loved', 0)
    const first = b.rankingOf(alice, tmdb('inception-2010')).created_at
    await save(client, 'inception-2010', 'okay', 0)
    expect(b.rankingOf(alice, tmdb('inception-2010')).created_at).toBe(first)
  })

  it('only changes the caller\'s own list', async () => {
    const a = await clientFor(alice)
    const bo = await clientFor(bob)
    await save(a, 'inception-2010', 'loved', 0)
    await save(bo, 'interstellar-2014', 'loved', 0)
    expect(b.listOf(alice)).toEqual([['inception-2010']])
    expect(b.listOf(bob)).toEqual([['interstellar-2014']])
  })

  it('rejects a bad category, a negative position, an unknown movie, and a logged-out caller', async () => {
    const client = await clientFor(alice)
    expect((await save(client, 'inception-2010', 'great', 0)).error.message).toMatch(/category/i)
    expect((await save(client, 'inception-2010', 'loved', -1)).error.message).toMatch(/position/i)
    expect((await client.rpc('save_ranking', { p_movie_id: 999999999, p_category: 'loved', p_position: 0 })).error.message).toMatch(/foreign key/i)

    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    expect((await save(anon, 'inception-2010', 'loved', 0)).error.message).toMatch(/not signed in/i)
  })
})

describe('remove_ranking', () => {
  it('removes a movie and closes the gap', async () => {
    const client = await clientFor(alice)
    b.seedList(alice, ['inception-2010', 'interstellar-2014', 'the-dark-knight-2008'])
    await client.rpc('remove_ranking', { p_movie_id: tmdb('interstellar-2014') })
    expect(b.listOf(alice)).toEqual([['inception-2010'], ['the-dark-knight-2008']])
  })

  it('leaves the other movie in a tie where it is', async () => {
    const client = await clientFor(alice)
    b.seedList(alice, ['inception-2010', { movie: 'interstellar-2014', tied: true }, 'the-dark-knight-2008'])
    await client.rpc('remove_ranking', { p_movie_id: tmdb('inception-2010') })
    expect(b.listOf(alice)).toEqual([['interstellar-2014'], ['the-dark-knight-2008']])
  })

  it('does nothing for a movie that isn\'t ranked', async () => {
    const client = await clientFor(alice)
    expect((await client.rpc('remove_ranking', { p_movie_id: tmdb('inception-2010') })).error).toBeNull()
  })
})

describe('friend requests', () => {
  it('sends a request, then reports it as already sent', async () => {
    const client = await clientFor(alice)
    expect((await client.rpc('send_friend_request', { p_user_id: bob.id })).data).toBe('sent')
    expect((await client.rpc('send_friend_request', { p_user_id: bob.id })).data).toBe('already_sent')
  })

  it('accepts when the other person had already asked', async () => {
    const a = await clientFor(alice)
    const bo = await clientFor(bob)
    await a.rpc('send_friend_request', { p_user_id: bob.id })
    expect((await bo.rpc('send_friend_request', { p_user_id: alice.id })).data).toBe('accepted')
    expect((await a.rpc('send_friend_request', { p_user_id: bob.id })).data).toBe('already_friends')
  })

  it('refuses yourself and unknown users', async () => {
    const client = await clientFor(alice)
    expect((await client.rpc('send_friend_request', { p_user_id: alice.id })).error.message).toMatch(/yourself/i)
    expect((await client.rpc('send_friend_request', { p_user_id: b.id() })).error.message).toMatch(/not found/i)
  })

  it('lists friendships with the right direction for each side', async () => {
    b.addFriendship(alice, bob, 'pending') // alice asked bob
    b.addFriendship(cara, alice, 'accepted')
    const a = await clientFor(alice)
    const bo = await clientFor(bob)
    const mine = (await a.rpc('get_friendships')).data
    expect(mine.find((f) => f.username === 'bob').direction).toBe('outgoing')
    expect(mine.find((f) => f.username === 'cara').direction).toBe('friends')
    expect((await bo.rpc('get_friendships')).data[0]).toMatchObject({ username: 'alice', direction: 'incoming' })
  })
})

describe('search_users', () => {
  it('matches the start of a username, ignoring case, and needs two characters', async () => {
    b.addUser({ username: 'Albert' })
    const client = await clientFor(bob)
    expect((await client.rpc('search_users', { q: 'al' })).data.map((u) => u.username)).toEqual(['alice', 'Albert'].sort((x, y) => x.localeCompare(y)))
    expect((await client.rpc('search_users', { q: 'a' })).data).toEqual([])
    expect((await client.rpc('search_users', { q: 'zz' })).data).toEqual([])
  })

  it('finds private users too (it only returns id and username)', async () => {
    const client = await clientFor(alice)
    expect((await client.rpc('search_users', { q: 'ca' })).data).toEqual([{ id: cara.id, username: 'cara' }])
  })

  it('returns nothing when logged out', async () => {
    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    expect((await anon.rpc('search_users', { q: 'al' })).data).toEqual([])
  })
})

describe('row level security', () => {
  it('shows public profiles to everyone, including logged-out visitors', async () => {
    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    const { data } = await anon.from('profiles').select('username').eq('id', alice.id).maybeSingle()
    expect(data).toEqual({ username: 'alice' })
  })

  it('hides a private profile from strangers and logged-out visitors, but not from the owner or friends', async () => {
    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    const hidden = async (client) => (await client.from('profiles').select('username').eq('id', cara.id).maybeSingle()).data
    expect(await hidden(anon)).toBeNull()
    expect(await hidden(await clientFor(alice))).toBeNull()
    expect(await hidden(await clientFor(cara))).toEqual({ username: 'cara' })

    b.addFriendship(alice, cara, 'accepted')
    expect(await hidden(await clientFor(alice))).toEqual({ username: 'cara' })
  })

  it('does not count a pending request as friendship', async () => {
    b.addFriendship(alice, cara, 'pending')
    const client = await clientFor(alice)
    expect((await client.from('profiles').select('username').eq('id', cara.id).maybeSingle()).data).toBeNull()
  })

  it('applies the same rule to rankings', async () => {
    b.seedList(cara, ['inception-2010'])
    b.seedList(alice, ['interstellar-2014'])
    const bo = await clientFor(bob)
    const read = async (client, user) =>
      (await client.from('rankings').select('movie_id, position, movies(title)').eq('user_id', user.id)).data
    expect(await read(bo, cara)).toEqual([])
    expect(await read(bo, alice)).toEqual([{ movie_id: tmdb('interstellar-2014'), position: 0, movies: { title: b.catalog('interstellar-2014').title } }])
  })

  it('lets you update only your own profile, and enforces the length limits', async () => {
    const client = await clientFor(alice)
    const own = await client.from('profiles').update({ bio: 'Hi' }).eq('id', alice.id).select('bio').single()
    expect(own.data).toEqual({ bio: 'Hi' })

    const other = await client.from('profiles').update({ bio: 'Hacked' }).eq('id', bob.id).select('bio').single()
    expect(other.error.code).toBe('PGRST116')
    expect(b.profileOf(bob).bio).toBeNull()

    const tooLong = await client.from('profiles').update({ bio: 'x'.repeat(301) }).eq('id', alice.id)
    expect(tooLong.error.message).toMatch(/check constraint/)
  })

  it('only lets the addressee accept a friend request', async () => {
    b.addFriendship(alice, bob, 'pending')
    const a = await clientFor(alice)
    const bo = await clientFor(bob)
    const byRequester = await a.from('friendships').update({ status: 'accepted' }).eq('requester_id', alice.id).eq('addressee_id', bob.id).select('requester_id')
    expect(byRequester.data).toEqual([])
    const byAddressee = await bo.from('friendships').update({ status: 'accepted' }).eq('requester_id', alice.id).eq('addressee_id', bob.id).select('requester_id')
    expect(byAddressee.data).toEqual([{ requester_id: alice.id }])
  })

  it('lets either side delete a friendship, and nobody else', async () => {
    b.addFriendship(alice, bob, 'accepted')
    const pair = `and(requester_id.eq.${alice.id},addressee_id.eq.${bob.id}),and(requester_id.eq.${bob.id},addressee_id.eq.${alice.id})`
    const stranger = await clientFor(cara)
    await stranger.from('friendships').delete().or(pair)
    expect(b.friendships).toHaveLength(1)
    const bo = await clientFor(bob)
    await bo.from('friendships').delete().or(pair)
    expect(b.friendships).toHaveLength(0)
  })

  it('only lets the service role write to movies', async () => {
    const client = await clientFor(alice)
    const row = { tmdb_id: 123, title: 'X', year: 2020, poster_path: null, genres: [], overview: '' }
    expect((await client.from('movies').upsert(row, { onConflict: 'tmdb_id' }).select().single()).error.code).toBe('42501')
    const admin = b.createClient(SUPABASE_URL, SERVICE_KEY)
    expect((await admin.from('movies').upsert(row, { onConflict: 'tmdb_id' }).select().single()).data.tmdb_id).toBe(123)
  })

  it('treats "_" in a username literally when escaped, like escapeLike does', async () => {
    b.addUser({ username: 'a_c' })
    b.addUser({ username: 'abc' })
    const admin = b.createClient(SUPABASE_URL, SERVICE_KEY)
    const found = await admin.from('profiles').select('username').ilike('username', 'a\\_c')
    expect(found.data).toEqual([{ username: 'a_c' }])
  })
})

describe('reviews', () => {
  const DUNE = 'dune-part-two-2024'
  const INCEPTION = 'inception-2010'

  const insertReview = (client, user, id, body = 'Great') =>
    client.from('reviews').insert({ user_id: user.id, movie_id: tmdb(id), body, is_spoiler: false }).select('*').single()

  it('can be written for a movie you have ranked, by you', async () => {
    b.seedList(alice, [DUNE])
    const client = await clientFor(alice)
    const { data, error } = await insertReview(client, alice, DUNE)
    expect(error).toBeNull()
    expect(data).toMatchObject({ user_id: alice.id, movie_id: tmdb(DUNE), body: 'Great', is_spoiler: false })
    expect(b.reviews).toHaveLength(1)
  })

  it('is refused for a movie you have not ranked, or as someone else', async () => {
    b.seedList(alice, [DUNE])
    b.seedList(bob, [INCEPTION])
    const client = await clientFor(alice)
    expect((await insertReview(client, alice, INCEPTION)).error.code).toBe('42501')
    expect((await insertReview(client, bob, INCEPTION)).error.code).toBe('42501')
    expect(b.reviews).toEqual([])
  })

  it('allows one review per user and movie, and 1 to 2000 characters', async () => {
    b.seedList(alice, [DUNE])
    const client = await clientFor(alice)
    await insertReview(client, alice, DUNE)
    expect((await insertReview(client, alice, DUNE, 'Again')).error.code).toBe('23505')
    b.reviews.length = 0
    expect((await insertReview(client, alice, DUNE, '')).error.code).toBe('23514')
    expect((await insertReview(client, alice, DUNE, 'ab'.repeat(1000) + 'a')).error.code).toBe('23514')
    expect((await insertReview(client, alice, DUNE, 'ab'.repeat(1000))).error).toBeNull()
  })

  it('follows profile privacy: public, own and friends can read; strangers cannot', async () => {
    b.seedList(cara, [DUNE])
    b.addReview(cara, DUNE, { body: 'Private thoughts' })
    b.seedList(bob, [INCEPTION])
    b.addReview(bob, INCEPTION, { body: 'Public thoughts' })

    const asAlice = await clientFor(alice)
    const seen = (await asAlice.from('reviews').select('body')).data.map((r) => r.body)
    expect(seen).toEqual(['Public thoughts']) // cara is private and not a friend

    b.addFriendship(alice, cara)
    expect((await asAlice.from('reviews').select('body')).data.map((r) => r.body).sort()).toEqual(['Private thoughts', 'Public thoughts'])

    const asCara = await clientFor(cara)
    expect((await asCara.from('reviews').select('body')).data.map((r) => r.body).sort()).toEqual(['Private thoughts', 'Public thoughts'])
  })

  it('lets only the author edit, and only the text and spoiler flag', async () => {
    b.seedList(alice, [DUNE])
    const review = b.addReview(alice, DUNE, { body: 'Before' })
    const asAlice = await clientFor(alice)
    const asBob = await clientFor(bob)

    const edited = await asAlice.from('reviews').update({ body: 'After', is_spoiler: true }).eq('id', review.id).select('*')
    expect(edited.data).toHaveLength(1)
    expect(edited.data[0]).toMatchObject({ body: 'After', is_spoiler: true })
    expect(edited.data[0].updated_at > edited.data[0].created_at).toBe(true)

    expect((await asBob.from('reviews').update({ body: 'Hijacked' }).eq('id', review.id).select('*')).data).toEqual([])
    expect((await asAlice.from('reviews').update({ movie_id: 1 }).eq('id', review.id).select('*')).error.code).toBe('42501')
    expect(b.reviews[0].body).toBe('After')
  })

  it('lets only the author delete', async () => {
    b.seedList(alice, [DUNE])
    const review = b.addReview(alice, DUNE)
    const asBob = await clientFor(bob)
    await asBob.from('reviews').delete().eq('id', review.id)
    expect(b.reviews).toHaveLength(1)
    const asAlice = await clientFor(alice)
    await asAlice.from('reviews').delete().eq('id', review.id)
    expect(b.reviews).toEqual([])
  })

  it('is deleted when the movie is un-ranked (remove_ranking)', async () => {
    b.seedList(alice, [DUNE, INCEPTION])
    b.addReview(alice, DUNE)
    b.addReview(alice, INCEPTION)
    const client = await clientFor(alice)
    await client.rpc('remove_ranking', { p_movie_id: tmdb(DUNE) })
    expect(b.reviews.map((r) => r.movie_id)).toEqual([tmdb(INCEPTION)])
  })
})

describe('review comments', () => {
  const DUNE = 'dune-part-two-2024'
  let review

  // alice's public review; bob and cara can see it (cara is private, but the review isn't hers)
  beforeEach(() => {
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Thoughts.' })
  })

  const comment = (client, user, body = 'Agreed', parentId = null) =>
    client.from('review_comments').insert({ review_id: review.id, user_id: user.id, parent_id: parentId, body }).select('*').single()

  it('can be written as yourself on a review you can see', async () => {
    const asBob = await clientFor(bob)
    const { data, error } = await comment(asBob, bob)
    expect(error).toBeNull()
    expect(data).toMatchObject({ review_id: review.id, user_id: bob.id, parent_id: null, body: 'Agreed' })
    expect((await comment(asBob, alice)).error.code).toBe('42501') // as someone else
  })

  it('cannot be written on a review you cannot see', async () => {
    b.seedList(cara, [DUNE])
    const hidden = b.addReview(cara, DUNE) // cara is private
    const asBob = await clientFor(bob)
    const { error } = await asBob.from('review_comments').insert({ review_id: hidden.id, user_id: bob.id, body: 'Hi' })
    expect(error.code).toBe('42501')
  })

  it('takes 1 to 2000 characters', async () => {
    const asBob = await clientFor(bob)
    expect((await comment(asBob, bob, '')).error.code).toBe('23514')
    expect((await comment(asBob, bob, 'ab'.repeat(1000) + 'a')).error.code).toBe('23514')
    expect((await comment(asBob, bob, 'ab'.repeat(1000))).error).toBeNull()
  })

  it('allows one level of replies and refuses replies to replies', async () => {
    const asBob = await clientFor(bob)
    const top = (await comment(asBob, bob, 'Top')).data
    const reply = await comment(asBob, bob, 'Reply', top.id)
    expect(reply.error).toBeNull()
    expect((await comment(asBob, bob, 'Reply to reply', reply.data.id)).error.code).toBe('23514')
    expect((await comment(asBob, bob, 'Orphan', '00000000-0000-4000-8000-0000000000ff')).error.code).toBe('23503')
  })

  it('refuses a reply that points at a comment on another review', async () => {
    b.seedList(bob, [DUNE])
    const other = b.addReview(bob, DUNE)
    const elsewhere = b.addComment(bob, other, { body: 'Elsewhere' })
    const asBob = await clientFor(bob)
    expect((await comment(asBob, bob, 'Cross', elsewhere.id)).error.code).toBe('23514')
  })

  it('lets only the commenter edit, and only the body', async () => {
    const mine = b.addComment(bob, review, { body: 'Before' })
    const asBob = await clientFor(bob)
    const asAlice = await clientFor(alice)

    const edited = await asBob.from('review_comments').update({ body: 'After' }).eq('id', mine.id).select('*')
    expect(edited.data[0].body).toBe('After')
    expect(edited.data[0].updated_at > edited.data[0].created_at).toBe(true)
    expect((await asAlice.from('review_comments').update({ body: 'Hijack' }).eq('id', mine.id).select('*')).data).toEqual([])
    expect((await asBob.from('review_comments').update({ review_id: 'x' }).eq('id', mine.id).select('*')).error.code).toBe('42501')
  })

  it('lets the commenter or the review author delete, and nobody else', async () => {
    const byBob = b.addComment(bob, review)
    const byBob2 = b.addComment(bob, review)
    const asCara = await clientFor(cara)
    await asCara.from('review_comments').delete().eq('id', byBob.id)
    expect(b.review_comments).toHaveLength(2) // a stranger can't

    const asBob = await clientFor(bob)
    await asBob.from('review_comments').delete().eq('id', byBob.id)
    expect(b.review_comments.map((c) => c.id)).toEqual([byBob2.id]) // the commenter can

    const asAlice = await clientFor(alice)
    await asAlice.from('review_comments').delete().eq('id', byBob2.id)
    expect(b.review_comments).toEqual([]) // the review's author can delete anyone's
  })

  it('deleting a comment deletes its replies, and deleting a review deletes its comments', async () => {
    const top = b.addComment(bob, review)
    b.addComment(cara, review, { parentId: top.id })
    const asBob = await clientFor(bob)
    await asBob.from('review_comments').delete().eq('id', top.id)
    expect(b.review_comments).toEqual([])

    b.addComment(bob, review)
    const asAlice = await clientFor(alice)
    await asAlice.from('reviews').delete().eq('id', review.id)
    expect(b.review_comments).toEqual([])
  })

  it('un-ranking the movie deletes the review and its comments', async () => {
    b.addComment(bob, review)
    const asAlice = await clientFor(alice)
    await asAlice.rpc('remove_ranking', { p_movie_id: tmdb(DUNE) })
    expect(b.reviews).toEqual([])
    expect(b.review_comments).toEqual([])
  })

  it('get_review_comments returns the thread with usernames, even for a private commenter', async () => {
    b.addComment(cara, review, { body: 'From a private profile' }) // cara is private, bob is not her friend
    b.addComment(bob, review, { body: 'Second' })
    const asBob = await clientFor(bob)
    const { data, error } = await asBob.rpc('get_review_comments', { p_review_id: review.id })
    expect(error).toBeNull()
    expect(data.map((c) => [c.username, c.body])).toEqual([['cara', 'From a private profile'], ['bob', 'Second']])
  })

  it('get_review_comments returns nothing for a review you cannot see', async () => {
    b.seedList(cara, [DUNE])
    const hidden = b.addReview(cara, DUNE)
    b.addComment(cara, hidden)
    const asBob = await clientFor(bob)
    expect((await asBob.rpc('get_review_comments', { p_review_id: hidden.id })).data).toEqual([])
    const asCara = await clientFor(cara)
    expect((await asCara.rpc('get_review_comments', { p_review_id: hidden.id })).data).toHaveLength(1)
  })
})

describe('reports', () => {
  const DUNE = 'dune-part-two-2024'
  let review
  let commentRow

  beforeEach(() => {
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE)
    commentRow = b.addComment(alice, review)
  })

  const report = (client, user, type, id, reason = 'Spam') =>
    client.from('reports').insert({ reporter_id: user.id, target_type: type, target_id: id, reason })

  it('can be filed as yourself about a review or a comment you can see', async () => {
    const asBob = await clientFor(bob)
    expect((await report(asBob, bob, 'review', review.id)).error).toBeNull()
    expect((await report(asBob, bob, 'comment', commentRow.id)).error).toBeNull()
    expect(b.reports.map((r) => r.target_type)).toEqual(['review', 'comment'])
  })

  it('is refused as someone else, or about something you cannot see or that does not exist', async () => {
    b.seedList(cara, [DUNE])
    const hidden = b.addReview(cara, DUNE)
    const asBob = await clientFor(bob)
    expect((await report(asBob, alice, 'review', review.id)).error.code).toBe('42501')
    expect((await report(asBob, bob, 'review', hidden.id)).error.code).toBe('42501')
    expect((await report(asBob, bob, 'comment', '00000000-0000-4000-8000-0000000000ff')).error.code).toBe('42501')
    expect((await report(asBob, bob, 'user', review.id)).error.code).toBe('42501')
  })

  it('takes a reason of 1 to 500 characters, once per reporter and target', async () => {
    const asBob = await clientFor(bob)
    expect((await report(asBob, bob, 'review', review.id, '')).error.code).toBe('23514')
    expect((await report(asBob, bob, 'review', review.id, 'a'.repeat(501))).error.code).toBe('23514')
    expect((await report(asBob, bob, 'review', review.id)).error).toBeNull()
    expect((await report(asBob, bob, 'review', review.id, 'Again')).error.code).toBe('23505')
  })

  it('cannot be read back through the API', async () => {
    const asBob = await clientFor(bob)
    await report(asBob, bob, 'review', review.id)
    const read = await asBob.from('reports').select('*')
    expect(read.error?.code).toBe('42501') // no select privilege at all
  })
})

describe('moderation checks (20261118000000_moderation_checks.sql)', () => {
  const DUNE = 'dune-part-two-2024'
  let review
  let commentRow

  beforeEach(() => {
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Original review' })
    commentRow = b.addComment(alice, review, { body: 'Original comment' })
  })

  const insertReview = (client, body) =>
    client.from('reviews').insert({ user_id: alice.id, movie_id: tmdb('inception-2010'), body })
  const insertComment = (client, body, extra = {}) =>
    client.from('review_comments').insert({ review_id: review.id, user_id: bob.id, body, ...extra })
  const report = (client, user, type, id, reason = 'Spam', extra = {}) =>
    client.from('reports').insert({ reporter_id: user.id, target_type: type, target_id: id, reason, ...extra })

  describe('flagged text', () => {
    it('is rejected on insert, for reviews and comments', async () => {
      b.seedList(alice, [DUNE, 'inception-2010'])
      const asAlice = await clientFor(alice)
      const asBob = await clientFor(bob)
      for (const bad of ['just kys', 'Kill Yourself', 'x '.repeat(3) + 'a'.repeat(21)]) {
        expect((await insertReview(asAlice, bad)).error).toMatchObject({ message: 'content_flagged', code: 'P0001' })
        expect((await insertComment(asBob, bad)).error).toMatchObject({ message: 'content_flagged', code: 'P0001' })
      }
      expect(b.reviews).toHaveLength(1)
      expect(b.review_comments).toHaveLength(1)
    })

    it('is rejected on update, and the old text stays', async () => {
      const asAlice = await clientFor(alice)
      const r = await asAlice.from('reviews').update({ body: 'go kys' }).eq('id', review.id)
      expect(r.error?.message).toBe('content_flagged')
      const c = await asAlice.from('review_comments').update({ body: '!'.repeat(30) }).eq('id', commentRow.id)
      expect(c.error?.message).toBe('content_flagged')
      expect(review.body).toBe('Original review')
      expect(commentRow.body).toBe('Original comment')
    })

    it('does not look at an edit that leaves the text alone', async () => {
      // `before update of body`: changing only the spoiler flag never runs the check.
      review.body = 'old kys text' // as if posted before the check existed
      const asAlice = await clientFor(alice)
      expect((await asAlice.from('reviews').update({ is_spoiler: true }).eq('id', review.id)).error).toBeNull()
      expect(review.is_spoiler).toBe(true)
    })

    it('lets normal text through, including "kys" inside a word and 20 repeats', async () => {
      const asBob = await clientFor(bob)
      for (const fine of ['Skys and monkeys', 'kyshtym', 'Sooooooo good', 'a'.repeat(20), 'I like turkeys']) {
        expect((await insertComment(asBob, fine)).error, fine).toBeNull()
      }
    })

    it('matches the phrase at the edges and next to punctuation', async () => {
      const asBob = await clientFor(bob)
      for (const bad of ['kys', 'KYS!', '(kys)', 'a_kys_b', 'you should kill yourself']) {
        expect((await insertComment(asBob, bad)).error?.message, bad).toBe('content_flagged')
      }
    })
  })

  describe('blank bodies and reasons', () => {
    it('are rejected for reviews and comments, on insert and update', async () => {
      b.seedList(alice, [DUNE, 'inception-2010'])
      const asAlice = await clientFor(alice)
      const asBob = await clientFor(bob)
      for (const blank of ['   ', '\n\t ', ' \r\n ']) {
        expect((await insertReview(asAlice, blank)).error?.code, JSON.stringify(blank)).toBe('23514')
        expect((await insertComment(asBob, blank)).error?.code).toBe('23514')
        expect((await asAlice.from('reviews').update({ body: blank }).eq('id', review.id)).error?.code).toBe('23514')
        expect((await asAlice.from('review_comments').update({ body: blank }).eq('id', commentRow.id)).error?.code).toBe('23514')
      }
      expect(review.body).toBe('Original review')
      expect(commentRow.body).toBe('Original comment')
    })

    it('are rejected for report reasons', async () => {
      const asBob = await clientFor(bob)
      expect((await report(asBob, bob, 'review', review.id, '  \n ')).error?.code).toBe('23514')
      expect(b.reports).toEqual([])
    })
  })

  describe('report snapshots', () => {
    it('are filled from the reported review or comment', async () => {
      const asBob = await clientFor(bob)
      expect((await report(asBob, bob, 'review', review.id)).error).toBeNull()
      expect((await report(asBob, bob, 'comment', commentRow.id)).error).toBeNull()
      const [onReview, onComment] = b.reports
      expect(onReview).toMatchObject({ target_user_id: alice.id, review_id: review.id, target_body: 'Original review', status: 'open', resolved_by: null, resolved_at: null })
      expect(onComment).toMatchObject({ target_user_id: alice.id, review_id: review.id, target_body: 'Original comment', status: 'open' })
    })

    it("ignore what the client sends for those columns", async () => {
      const asBob = await clientFor(bob)
      const lies = {
        target_user_id: bob.id,
        review_id: '00000000-0000-4000-8000-0000000000ff',
        target_body: 'Something else',
        status: 'hidden',
        resolved_by: bob.id,
        resolved_at: '2020-01-01T00:00:00Z',
      }
      expect((await report(asBob, bob, 'review', review.id, 'Spam', lies)).error).toBeNull()
      expect(b.reports[0]).toMatchObject({ target_user_id: alice.id, review_id: review.id, target_body: 'Original review', status: 'open', resolved_by: null, resolved_at: null })
    })

    it("can't be filed about your own review or comment", async () => {
      const asAlice = await clientFor(alice)
      expect((await report(asAlice, alice, 'review', review.id)).error).toMatchObject({ message: 'cannot_report_self', code: '42501' })
      expect((await report(asAlice, alice, 'comment', commentRow.id)).error?.message).toBe('cannot_report_self')
      const bobsComment = b.addComment(bob, review, { body: 'Bob here' })
      expect((await report(asAlice, alice, 'comment', bobsComment.id)).error).toBeNull() // someone else's is fine
      expect(b.reports).toHaveLength(1)
    })

    it('stay the same when the target is edited or deleted afterwards', async () => {
      const asBob = await clientFor(bob)
      const asAlice = await clientFor(alice)
      await report(asBob, bob, 'review', review.id)
      await report(asBob, bob, 'comment', commentRow.id)
      const before = JSON.parse(JSON.stringify(b.reports))

      await asAlice.from('reviews').update({ body: 'Edited review' }).eq('id', review.id)
      await asAlice.from('review_comments').update({ body: 'Edited comment' }).eq('id', commentRow.id)
      expect(b.reports).toEqual(before)

      await asAlice.from('reviews').delete().eq('id', review.id) // takes the comment with it
      expect(b.reviews).toEqual([])
      expect(b.reports).toEqual(before)
      expect(b.reports.map((r) => r.target_body)).toEqual(['Original review', 'Original comment'])
    })

    it('are empty when the target does not exist, and the report is refused', async () => {
      const asBob = await clientFor(bob)
      expect((await report(asBob, bob, 'comment', '00000000-0000-4000-8000-0000000000ff')).error?.code).toBe('42501')
      expect(b.reports).toEqual([])
    })
  })
})

describe('moderation: hidden content (20261119000000_moderation_hidden.sql)', () => {
  const DUNE = 'dune-part-two-2024'
  let dan
  let mod
  let review // alice's review of Dune
  let top // cara's top-level comment on it
  let reply // bob's reply to cara's comment

  beforeEach(() => {
    dan = b.addUser({ username: 'dan' })
    mod = b.addUser({ username: 'mod', is_moderator: true })
    cara.is_public = true // cara is private in the other suites; here she comments openly
    b.profileOf(cara).is_public = true
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Original review' })
    top = b.addComment(cara, review, { body: 'Top-level comment' })
    reply = b.addComment(bob, review, { body: 'A reply', parentId: top.id })
  })

  const anon = () => b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
  // Who is looking: logged out, a stranger, the author, a moderator.
  const viewers = async () => ({ out: anon(), other: await clientFor(dan), author: await clientFor(alice), moderator: await clientFor(mod) })
  const asMod = () => clientFor(mod)
  const hide = async (type, id, reason = null) => {
    const { error } = await (await asMod()).rpc('moderate_content', { p_target_type: type, p_target_id: id, p_action: 'hide', p_reason: reason })
    expect(error).toBeNull()
  }
  const moderate = async (client, type, id, action, reason = null) =>
    client.rpc('moderate_content', { p_target_type: type, p_target_id: id, p_action: action, p_reason: reason })
  const report = async (user, type, id, reason = 'Rude') => {
    const { error } = await (await clientFor(user)).from('reports').insert({ reporter_id: user.id, target_type: type, target_id: id, reason })
    expect(error).toBeNull()
  }
  const reviewIds = async (client) => (await client.from('reviews').select('id')).data.map((r) => r.id)
  const commentIds = async (client) => (await client.from('review_comments').select('id')).data.map((c) => c.id)

  describe('who can set what', () => {
    it('does not let a user make themselves a moderator', async () => {
      const asAlice = await clientFor(alice)
      const { error } = await asAlice.from('profiles').update({ is_moderator: true }).eq('id', alice.id)
      expect(error?.code).toBe('42501')
      expect(b.profileOf(alice).is_moderator).toBe(false)
      // The columns users may edit still work.
      expect((await asAlice.from('profiles').update({ bio: 'hi' }).eq('id', alice.id)).error).toBeNull()
    })

    it('does not let users write the hidden columns, on their own posts either', async () => {
      const asAlice = await clientFor(alice)
      const asCara = await clientFor(cara)
      for (const column of ['hidden_at', 'hidden_by', 'hidden_reason']) {
        const value = column === 'hidden_at' ? '2026-01-01T00:00:00Z' : column === 'hidden_by' ? alice.id : 'x'
        expect((await asAlice.from('reviews').update({ [column]: value }).eq('id', review.id)).error?.code).toBe('42501')
        expect((await asCara.from('review_comments').update({ [column]: value }).eq('id', top.id)).error?.code).toBe('42501')
      }
      expect(review.hidden_at).toBeNull()
      expect(top.hidden_at).toBeNull()
    })
  })

  describe('a hidden review', () => {
    beforeEach(async () => {
      await hide('review', review.id, 'Off topic')
    })

    it('is gone for logged-out visitors and other users, and visible to its author and moderators', async () => {
      const v = await viewers()
      expect(await reviewIds(v.out)).toEqual([])
      expect(await reviewIds(v.other)).toEqual([])
      expect(await reviewIds(v.author)).toEqual([review.id])
      expect(await reviewIds(v.moderator)).toEqual([review.id])
      const asAuthor = await v.author.from('reviews').select('id, hidden_at, hidden_reason').eq('id', review.id).single()
      expect(asAuthor.data).toMatchObject({ hidden_reason: 'Off topic' })
      expect(asAuthor.data.hidden_at).toBeTruthy()
    })

    it('hides its comments too, except from its author and moderators', async () => {
      const v = await viewers()
      expect(await commentIds(v.out)).toEqual([])
      expect(await commentIds(v.other)).toEqual([])
      expect((await v.other.rpc('get_review_comments', { p_review_id: review.id })).data).toEqual([])
      expect((await v.out.rpc('get_review_comments', { p_review_id: review.id })).data).toEqual([])
      expect((await v.author.rpc('get_review_comments', { p_review_id: review.id })).data).toHaveLength(2)
      expect((await v.moderator.rpc('get_review_comments', { p_review_id: review.id })).data).toHaveLength(2)
      expect((await v.author.from('review_comments').select('id')).data).toHaveLength(2)
    })

    it('is left out of the community feed for everyone, its author and moderators too', async () => {
      const v = await viewers()
      for (const client of Object.values(v)) expect((await client.rpc('get_review_feed')).data).toEqual([])
      await moderate(v.moderator, 'review', review.id, 'restore')
      expect((await v.other.rpc('get_review_feed')).data.map((r) => r.id)).toEqual([review.id])
    })

    it('can still be edited and deleted by its author, and editing does not unhide it', async () => {
      const asAlice = await clientFor(alice)
      const edited = await asAlice.from('reviews').update({ body: 'Rewritten' }).eq('id', review.id).select('*')
      expect(edited.error).toBeNull()
      expect(edited.data[0]).toMatchObject({ body: 'Rewritten' })
      expect(edited.data[0].hidden_at).toBeTruthy()
      expect((await asAlice.from('reviews').delete().eq('id', review.id)).error).toBeNull()
      expect(b.reviews).toEqual([])
    })

    it('can not be commented on, by anyone', async () => {
      for (const user of [alice, bob, mod]) {
        const client = await clientFor(user)
        const { error } = await client.from('review_comments').insert({ review_id: review.id, user_id: user.id, body: 'Hello' })
        expect(error?.code, user.username).toBe('42501')
      }
      expect(b.review_comments).toHaveLength(2)
    })

    it('can not be reported by someone who can not see it', async () => {
      const asDan = await clientFor(dan)
      const { error } = await asDan.from('reports').insert({ reporter_id: dan.id, target_type: 'review', target_id: review.id, reason: 'x' })
      expect(error?.code).toBe('42501')
    })
  })

  describe('a hidden comment', () => {
    beforeEach(async () => {
      await hide('comment', top.id, 'Insult')
    })

    it('is a placeholder with no text, user or username for other people', async () => {
      const v = await viewers()
      for (const client of [v.out, v.other, v.author]) {
        const rows = (await client.rpc('get_review_comments', { p_review_id: review.id })).data
        const placeholder = rows.find((c) => c.id === top.id)
        expect(placeholder).toMatchObject({ body: null, user_id: null, username: null, is_hidden: true, hidden_reason: null, review_id: review.id })
      }
    })

    it('keeps its replies in the thread', async () => {
      const rows = (await (await clientFor(dan)).rpc('get_review_comments', { p_review_id: review.id })).data
      expect(rows.map((c) => c.id)).toEqual([top.id, reply.id])
      expect(rows[1]).toMatchObject({ parent_id: top.id, body: 'A reply', username: 'bob', is_hidden: false })
    })

    it('shows its text to its own author and to moderators', async () => {
      const asCara = await clientFor(cara)
      const own = (await asCara.rpc('get_review_comments', { p_review_id: review.id })).data.find((c) => c.id === top.id)
      expect(own).toMatchObject({ body: 'Top-level comment', user_id: cara.id, username: 'cara', is_hidden: true, hidden_reason: 'Insult' })
      const seen = (await (await asMod()).rpc('get_review_comments', { p_review_id: review.id })).data.find((c) => c.id === top.id)
      expect(seen).toMatchObject({ body: 'Top-level comment', username: 'cara', is_hidden: true })
    })

    it('is not readable straight from the table by other people', async () => {
      const v = await viewers()
      expect(await commentIds(v.out)).toEqual([reply.id])
      expect(await commentIds(v.other)).toEqual([reply.id])
      expect(await commentIds(v.author)).toEqual([reply.id]) // the review's author, not the comment's
      expect((await commentIds(await clientFor(cara))).sort()).toEqual([top.id, reply.id].sort())
      expect((await commentIds(v.moderator)).sort()).toEqual([top.id, reply.id].sort())
    })

    it('does not count towards the comment count, except for people who can read it', async () => {
      const count = async (client) => (await client.from('reviews').select('id, review_comments(count)').eq('id', review.id).single()).data.review_comments[0].count
      const v = await viewers()
      expect(await count(v.out)).toBe(1)
      expect(await count(v.other)).toBe(1)
      expect(await count(v.moderator)).toBe(2)
    })

    it('does not count in the community feed', async () => {
      const row = (await (await clientFor(dan)).rpc('get_review_feed')).data.find((r) => r.id === review.id)
      expect(row.comment_count).toBe(1)
    })

    it('can not be replied to', async () => {
      // A stranger can't see it, so for them it doesn't exist.
      const asDan = await clientFor(dan)
      expect((await asDan.from('review_comments').insert({ review_id: review.id, user_id: dan.id, parent_id: top.id, body: 'Hi' })).error?.code).toBe('23503')
      // Its author and moderators can see it, and are told why.
      for (const user of [cara, mod]) {
        const client = await clientFor(user)
        const { error } = await client.from('review_comments').insert({ review_id: review.id, user_id: user.id, parent_id: top.id, body: 'Hi' })
        expect(error, user.username).toMatchObject({ code: '23514', message: "Can't reply to a hidden comment" })
      }
      expect(b.review_comments).toHaveLength(2)
    })

    it('can still be edited and deleted by its author, and editing does not unhide it', async () => {
      const asCara = await clientFor(cara)
      const edited = await asCara.from('review_comments').update({ body: 'Sorry' }).eq('id', top.id).select('*')
      expect(edited.error).toBeNull()
      expect(edited.data[0].hidden_at).toBeTruthy()
      expect((await asCara.from('review_comments').delete().eq('id', top.id)).error).toBeNull()
      expect(b.review_comments.map((c) => c.id)).toEqual([]) // the reply goes with it
    })
  })

  describe('moderator functions', () => {
    it('refuse everyone who is not a moderator', async () => {
      for (const client of [anon(), await clientFor(alice), await clientFor(dan)]) {
        expect((await client.rpc('get_reports')).error).toMatchObject({ message: 'not_moderator', code: '42501' })
        expect((await moderate(client, 'review', review.id, 'hide')).error).toMatchObject({ message: 'not_moderator', code: '42501' })
        expect((await moderate(client, 'review', review.id, 'dismiss')).error?.message).toBe('not_moderator')
      }
      expect(review.hidden_at).toBeNull()
    })

    it('hide marks every open report on the target as hidden, and records who and why', async () => {
      await report(bob, 'comment', top.id, 'Rude')
      await report(dan, 'comment', top.id, 'Nasty')
      await report(dan, 'review', review.id, 'Other thing')
      await hide('comment', top.id, '  Insulting  ')
      expect(top).toMatchObject({ hidden_by: mod.id, hidden_reason: 'Insulting' })
      const [one, two, other] = b.reports
      for (const r of [one, two]) expect(r).toMatchObject({ status: 'hidden', resolved_by: mod.id })
      expect(one.resolved_at).toBeTruthy()
      expect(other.status).toBe('open')
    })

    it('hide leaves already-resolved reports alone and takes an empty reason as none', async () => {
      await report(bob, 'comment', top.id)
      await moderate(await asMod(), 'comment', top.id, 'dismiss')
      await hide('comment', top.id, '   ')
      expect(b.reports[0].status).toBe('dismissed')
      expect(top.hidden_reason).toBeNull()
    })

    it('restore un-hides but leaves the reports as they are', async () => {
      await report(bob, 'comment', top.id)
      await hide('comment', top.id, 'Insult')
      const before = JSON.parse(JSON.stringify(b.reports))
      expect((await moderate(await asMod(), 'comment', top.id, 'restore')).error).toBeNull()
      expect(top).toMatchObject({ hidden_at: null, hidden_by: null, hidden_reason: null })
      expect(b.reports).toEqual(before)
    })

    it('dismiss clears the open reports and keeps the content visible', async () => {
      await report(bob, 'review', review.id)
      await report(dan, 'review', review.id)
      expect((await moderate(await asMod(), 'review', review.id, 'dismiss')).error).toBeNull()
      expect(b.reports.map((r) => [r.status, r.resolved_by])).toEqual([['dismissed', mod.id], ['dismissed', mod.id]])
      expect(review.hidden_at).toBeNull()
    })

    it('dismiss works on deleted targets, hide and restore do not', async () => {
      await report(bob, 'comment', top.id)
      const asCara = await clientFor(cara)
      await asCara.from('review_comments').delete().eq('id', top.id)
      const client = await asMod()
      expect((await moderate(client, 'comment', top.id, 'hide')).error).toMatchObject({ message: 'target_not_found' })
      expect((await moderate(client, 'comment', top.id, 'restore')).error?.message).toBe('target_not_found')
      expect(b.reports[0].status).toBe('open') // a failed hide resolves nothing
      expect((await moderate(client, 'comment', top.id, 'dismiss')).error).toBeNull()
      expect(b.reports[0].status).toBe('dismissed')
    })

    it('rejects unknown types and actions, and reasons over 500 characters', async () => {
      const client = await asMod()
      expect((await moderate(client, 'user', review.id, 'hide')).error?.code).toBe('22023')
      expect((await moderate(client, 'review', review.id, 'delete')).error?.code).toBe('22023')
      expect((await moderate(client, 'review', review.id, 'hide', 'ab'.repeat(251))).error?.code).toBe('22023')
      expect(review.hidden_at).toBeNull()
    })

    it('hiding and restoring do not change updated_at, an edit does', async () => {
      const before = { review: review.updated_at, comment: top.updated_at }
      await hide('review', review.id)
      await hide('comment', top.id)
      expect([review.updated_at, top.updated_at]).toEqual([before.review, before.comment])
      const client = await asMod()
      await moderate(client, 'review', review.id, 'restore')
      await moderate(client, 'comment', top.id, 'restore')
      expect([review.updated_at, top.updated_at]).toEqual([before.review, before.comment])
      await (await clientFor(alice)).from('reviews').update({ body: 'Edited' }).eq('id', review.id)
      expect(review.updated_at).not.toBe(before.review)
    })

    describe('get_reports', () => {
      it('gives one row per target with the count, reasons, snapshot and current state', async () => {
        await report(bob, 'comment', top.id, 'Rude')
        await report(dan, 'comment', top.id, 'Nasty')
        await (await clientFor(cara)).from('review_comments').update({ body: 'Edited after the reports' }).eq('id', top.id)
        const { data, error } = await (await asMod()).rpc('get_reports')
        expect(error).toBeNull()
        expect(data).toHaveLength(1)
        expect(data[0]).toMatchObject({
          target_type: 'comment',
          target_id: top.id,
          review_id: review.id,
          review_author_username: 'alice',
          target_author_username: 'cara',
          target_body: 'Top-level comment', // as reported
          current_body: 'Edited after the reports',
          is_deleted: false,
          is_hidden: false,
          report_count: 2,
          status: 'open',
          resolved_by_username: null,
          resolved_at: null,
        })
        expect(data[0].reports.map((r) => [r.reason, r.reporter])).toEqual([['Rude', 'bob'], ['Nasty', 'dan']])
      })

      it('takes the text from the earliest report, orders by newest report, and pages', async () => {
        await report(bob, 'comment', top.id, 'First')
        await report(bob, 'review', review.id, 'Second')
        await report(dan, 'comment', top.id, 'Third') // makes the comment the most recently reported
        const client = await asMod()
        const all = (await client.rpc('get_reports')).data
        expect(all.map((r) => r.target_type)).toEqual(['comment', 'review'])
        expect((await client.rpc('get_reports', { p_limit: 1 })).data.map((r) => r.target_type)).toEqual(['comment'])
        expect((await client.rpc('get_reports', { p_limit: 1, p_offset: 1 })).data.map((r) => r.target_type)).toEqual(['review'])
      })

      it('shows deleted and hidden targets, and filters by status', async () => {
        await report(bob, 'comment', top.id)
        await report(bob, 'review', review.id)
        const client = await asMod()
        await (await clientFor(cara)).from('review_comments').delete().eq('id', top.id)
        await hide('review', review.id, 'Spam') // after the delete: with the review hidden, cara could no longer reach her comment

        expect((await client.rpc('get_reports')).data.map((r) => r.target_id)).toEqual([top.id])
        const open = (await client.rpc('get_reports', { p_status: 'open' })).data[0]
        expect(open).toMatchObject({ is_deleted: true, current_body: null, target_body: 'Top-level comment' })

        const resolved = (await client.rpc('get_reports', { p_status: 'resolved' })).data
        expect(resolved).toHaveLength(1)
        expect(resolved[0]).toMatchObject({ target_id: review.id, status: 'hidden', is_hidden: true, resolved_by_username: 'mod' })
        expect(resolved[0].resolved_at).toBeTruthy()
        expect((await client.rpc('get_reports', { p_status: 'hidden' })).data).toHaveLength(1)
        expect((await client.rpc('get_reports', { p_status: 'dismissed' })).data).toEqual([])
        expect((await client.rpc('get_reports', { p_status: 'nope' })).error?.code).toBe('22023')
      })

      it('keeps old and new reports on the same target as separate rows', async () => {
        await report(bob, 'review', review.id, 'Old')
        await hide('review', review.id)
        const client = await asMod()
        await moderate(client, 'review', review.id, 'restore')
        await report(dan, 'review', review.id, 'New')
        expect((await client.rpc('get_reports', { p_status: 'open' })).data.map((r) => r.report_count)).toEqual([1])
        expect((await client.rpc('get_reports', { p_status: 'resolved' })).data.map((r) => r.status)).toEqual(['hidden'])
      })
    })
  })

  describe('notifications about hidden content', () => {
    // cara commented on alice's review, and bob replied to cara: cara gets a
    // 'reply' notification, alice a 'comment' one. (addComment fires the same
    // triggers as the real insert.)
    const panel = async (user) => (await (await clientFor(user)).rpc('get_notifications')).data
    const replyNotice = async () => (await panel(cara)).find((n) => n.type === 'reply')
    const open = async (user, id) => (await (await clientFor(user)).rpc('open_notification', { p_id: id })).data[0]

    it('says a notification about a hidden comment is no longer available, and comes back after restore', async () => {
      expect(await replyNotice()).toMatchObject({ available: true, preview: 'A reply' })
      await hide('comment', reply.id)
      expect(await replyNotice()).toMatchObject({ available: false, preview: null })
      expect((await panel(alice)).find((n) => n.comment_id === top.id)).toMatchObject({ available: true }) // cara's comment, still fine
      await moderate(await asMod(), 'comment', reply.id, 'restore')
      expect(await replyNotice()).toMatchObject({ available: true, preview: 'A reply' })
    })

    it('says so when the review is hidden, for everyone including its author', async () => {
      await hide('review', review.id)
      expect((await replyNotice()).available).toBe(false)
      // (alice also gets a 'content_hidden' notice now, which stays available; look at the comment one)
      const aliceComment = async () => (await panel(alice)).find((n) => n.type === 'comment')
      expect((await aliceComment()).available).toBe(false)
      await moderate(await asMod(), 'review', review.id, 'restore')
      expect((await replyNotice()).available).toBe(true)
      expect((await aliceComment()).available).toBe(true)
    })

    it('keeps the row but drops the review author and movie title for a hidden review, and restore brings them back', async () => {
      const title = b.catalog(DUNE).title
      expect(await replyNotice()).toMatchObject({ review_author_username: 'alice', movie_title: title })

      await hide('review', review.id)
      const hidden = await replyNotice()
      expect(hidden).toMatchObject({ type: 'reply', actor_username: 'bob', available: false, review_author_username: null, movie_title: null, preview: null })
      const opened = await open(cara, hidden.id)
      expect(opened).toMatchObject({ available: false, type: 'reply', review_id: review.id, review_author_username: null })

      await moderate(await asMod(), 'review', review.id, 'restore')
      expect(await replyNotice()).toMatchObject({ available: true, review_author_username: 'alice', movie_title: title, preview: 'A reply' })
      expect(await open(cara, hidden.id)).toMatchObject({ available: true, review_author_username: 'alice' })
    })

    it('still gives the review author and moderators the username and title of a hidden review', async () => {
      const title = b.catalog(DUNE).title
      await hide('review', review.id)
      const aliceNotice = (await panel(alice)).find((n) => n.comment_id === top.id)
      expect(aliceNotice).toMatchObject({ available: false, review_author_username: 'alice', movie_title: title })
      // A moderator who is also a recipient: cara's comment on a review mod wrote? Use a notice addressed to the moderator.
      b.addNotification(mod.id, bob.id, 'reply', { review_id: review.id, comment_id: reply.id })
      const modNotice = (await panel(mod))[0]
      expect(modNotice).toMatchObject({ available: false, review_author_username: 'alice', movie_title: title, preview: null })
    })
  })
})

describe('table privileges on the review tables', () => {
  const DUNE = 'dune-part-two-2024'
  const anonClient = () => b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })

  it('lets a signed-out visitor read the reviews and comments of public profiles, and only those', async () => {
    b.seedList(bob, [DUNE])
    const open = b.addReview(bob, DUNE, { body: 'Public' })
    b.addComment(alice, open)
    b.seedList(cara, [DUNE])
    b.addReview(cara, DUNE, { body: 'Private' })

    const anon = anonClient()
    expect((await anon.from('reviews').select('body')).data.map((r) => r.body)).toEqual(['Public'])
    expect((await anon.from('review_comments').select('body')).data).toHaveLength(1)
    expect((await anon.rpc('get_review_comments', { p_review_id: open.id })).data).toHaveLength(1)
  })

  it('does not let a signed-out visitor write anything', async () => {
    b.seedList(bob, [DUNE])
    const review = b.addReview(bob, DUNE)
    const anon = anonClient()
    expect((await anon.from('reviews').insert({ user_id: bob.id, movie_id: tmdb(DUNE), body: 'x' })).error.code).toBe('42501')
    expect((await anon.from('review_comments').insert({ review_id: review.id, user_id: bob.id, body: 'x' })).error.code).toBe('42501')
    expect((await anon.from('reports').insert({ reporter_id: bob.id, target_type: 'review', target_id: review.id, reason: 'x' })).error.code).toBe('42501')
    expect((await anon.from('reviews').delete().eq('id', review.id)).error.code).toBe('42501')
    expect(b.reviews).toHaveLength(1)
  })
})

describe('notifications', () => {
  const DUNE = 'dune-part-two-2024'
  let review // alice's review of Dune

  beforeEach(() => {
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Thoughts.' })
  })

  const comment = async (user, parentId = null, body = 'Agreed') => {
    const client = await clientFor(user)
    const { data, error } = await client
      .from('review_comments')
      .insert({ review_id: review.id, user_id: user.id, parent_id: parentId, body })
      .select('*')
      .single()
    expect(error).toBeNull()
    return data
  }
  const mine = async (user) => {
    const { data, error } = await (await clientFor(user)).rpc('get_notifications')
    expect(error).toBeNull()
    return data
  }

  describe('comment triggers', () => {
    it('tells the review author about a top-level comment', async () => {
      const c = await comment(bob)
      expect(await mine(alice)).toEqual([
        expect.objectContaining({
          type: 'comment',
          actor_username: 'bob',
          review_id: review.id,
          comment_id: c.id,
          review_author_username: 'alice',
          movie_title: b.catalog(DUNE).title,
          preview: 'Agreed',
          available: true,
          seen_at: null,
          read_at: null,
        }),
      ])
      expect(await mine(bob)).toEqual([])
    })

    it('does not tell you about your own comment on your own review', async () => {
      await comment(alice)
      expect(b.notifications).toEqual([])
    })

    it('tells the parent author about a reply, and the review author too', async () => {
      const top = await comment(bob)
      const reply = await comment(cara, top.id, 'Same')
      expect(await mine(bob)).toEqual([expect.objectContaining({ type: 'reply', actor_username: 'cara', comment_id: reply.id })])
      const forAlice = await mine(alice)
      expect(forAlice.map((n) => n.type).sort()).toEqual(['comment', 'comment'])
      expect(forAlice.find((n) => n.comment_id === reply.id).actor_username).toBe('cara')
    })

    it('sends only one notification when the review author is the parent author', async () => {
      const top = await comment(alice)
      const reply = await comment(bob, top.id)
      expect(b.notifications).toEqual([expect.objectContaining({ recipient_id: alice.id, type: 'reply', comment_id: reply.id })])
    })

    it('gives nothing for replying to yourself, and nothing extra when you own the review', async () => {
      const top = await comment(bob)
      b.notifications.length = 0
      await comment(bob, top.id) // bob replies to bob: only the review author hears
      expect(b.notifications.map((n) => [n.recipient_id, n.type])).toEqual([[alice.id, 'comment']])
      b.notifications.length = 0
      await comment(alice, top.id) // alice (review author) replies to bob: only bob hears
      expect(b.notifications.map((n) => [n.recipient_id, n.type])).toEqual([[bob.id, 'reply']])
    })
  })

  describe('friend requests', () => {
    it('notifies the addressee of a new request', async () => {
      const asBob = await clientFor(bob)
      await asBob.rpc('send_friend_request', { p_user_id: alice.id })
      expect(await mine(alice)).toEqual([expect.objectContaining({ type: 'friend_request', actor_username: 'bob', available: true })])
      expect(await mine(bob)).toEqual([])
    })

    it('does not notify when a mutual request is accepted', async () => {
      await (await clientFor(bob)).rpc('send_friend_request', { p_user_id: alice.id })
      const before = b.notifications.length
      await (await clientFor(alice)).rpc('send_friend_request', { p_user_id: bob.id })
      expect(b.notifications).toHaveLength(before)
      expect(b.notifications.every((n) => n.recipient_id === alice.id)).toBe(true)
    })

    it('marks the notification read when the request is accepted, declined or cancelled', async () => {
      const asAlice = await clientFor(alice)
      const asBob = await clientFor(bob)
      const asCara = await clientFor(cara)
      await asBob.rpc('send_friend_request', { p_user_id: alice.id })
      await asCara.rpc('send_friend_request', { p_user_id: alice.id })
      expect(b.notifications.every((n) => n.read_at === null)).toBe(true)

      await asAlice.from('friendships').update({ status: 'accepted' }).eq('requester_id', bob.id).eq('addressee_id', alice.id)
      await asAlice.from('friendships').delete().eq('requester_id', cara.id).eq('addressee_id', alice.id)
      const rows = await mine(alice)
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        expect(row.read_at).not.toBeNull()
        expect(row.seen_at).not.toBeNull()
      }
      expect(rows.find((r) => r.actor_username === 'bob').available).toBe(false) // accepted: not pending any more
    })

    it('says "not available" once the sender cancels', async () => {
      const asBob = await clientFor(bob)
      await asBob.rpc('send_friend_request', { p_user_id: alice.id })
      await asBob.from('friendships').delete().eq('requester_id', bob.id)
      expect((await mine(alice))[0]).toMatchObject({ available: false, read_at: expect.any(String) })
    })
  })

  describe('blend invites', () => {
    let blend
    beforeEach(() => {
      blend = b.addBlend(bob)
    })

    it('notifies the invitee', async () => {
      b.addBlendInvite(blend, bob, alice)
      expect(await mine(alice)).toEqual([expect.objectContaining({ type: 'blend_invite', actor_username: 'bob', available: true })])
      expect(await mine(bob)).toEqual([])
    })

    it('marks it read when the invite is accepted or declined, and then it is not available', async () => {
      const accepted = b.addBlendInvite(blend, bob, alice)
      const declined = b.addBlendInvite(blend, bob, cara)
      b.setBlendInviteStatus(accepted, 'accepted')
      b.setBlendInviteStatus(declined, 'declined')
      for (const user of [alice, cara]) {
        expect(await mine(user)).toEqual([expect.objectContaining({ available: false, read_at: expect.any(String) })])
      }
    })

    it('is not available once it has expired', async () => {
      b.addBlendInvite(blend, bob, alice, { expiresAt: new Date(Date.now() - 1000).toISOString() })
      expect((await mine(alice))[0].available).toBe(false)
    })
  })

  describe('when the target is gone', () => {
    it('keeps the notification but says it is unavailable and drops the preview, when the comment is deleted', async () => {
      const c = await comment(bob)
      await (await clientFor(bob)).from('review_comments').delete().eq('id', c.id)
      expect(await mine(alice)).toEqual([expect.objectContaining({ comment_id: c.id, available: false, preview: null })])
    })

    it('does the same when the whole review is deleted', async () => {
      await comment(bob)
      await (await clientFor(alice)).from('reviews').delete().eq('id', review.id)
      expect(await mine(alice)).toEqual([
        expect.objectContaining({ available: false, preview: null, review_author_username: null, movie_title: null }),
      ])
    })

    it('does the same when the movie is un-ranked (which deletes the review)', async () => {
      await comment(bob)
      await (await clientFor(alice)).rpc('remove_ranking', { p_movie_id: tmdb(DUNE) })
      expect(b.reviews).toEqual([])
      expect(await mine(alice)).toEqual([expect.objectContaining({ available: false, preview: null })])
    })

    it('is unavailable, and reveals nothing, when you cannot see the review author', async () => {
      const top = await comment(alice)
      b.profiles.find((p) => p.id === alice.id).is_public = false // bob isn't alice's friend
      const n = b.addNotification(bob.id, cara.id, 'reply', { review_id: review.id, comment_id: top.id })
      expect((await mine(bob)).find((row) => row.id === n.id)).toMatchObject({
        available: false,
        preview: null,
        review_author_username: null,
        movie_title: null,
      })
    })

    it('a report on its own changes nothing', async () => {
      const c = await comment(bob)
      await (await clientFor(cara)).from('reports').insert({ reporter_id: cara.id, target_type: 'comment', target_id: c.id, reason: 'rude' })
      expect((await mine(alice))[0]).toMatchObject({ available: true, preview: 'Agreed' })
    })
  })

  describe('open_notification', () => {
    it('marks it read and seen, and returns where to go', async () => {
      const c = await comment(bob)
      const asAlice = await clientFor(alice)
      const id = (await mine(alice))[0].id
      const { data, error } = await asAlice.rpc('open_notification', { p_id: id })
      expect(error).toBeNull()
      expect(data).toEqual([{ available: true, type: 'comment', review_id: review.id, comment_id: c.id, review_author_username: 'alice', movie_id: null }])
      expect((await mine(alice))[0]).toMatchObject({ read_at: expect.any(String), seen_at: expect.any(String) })
    })

    it('checks availability at click time', async () => {
      const c = await comment(bob)
      const id = (await mine(alice))[0].id
      await (await clientFor(bob)).from('review_comments').delete().eq('id', c.id)
      const { data } = await (await clientFor(alice)).rpc('open_notification', { p_id: id })
      expect(data).toEqual([expect.objectContaining({ available: false, type: 'comment' })])
    })

    it("returns nothing, and changes nothing, for someone else's notification", async () => {
      await comment(bob)
      const id = (await mine(alice))[0].id
      const { data, error } = await (await clientFor(cara)).rpc('open_notification', { p_id: id })
      expect(error).toBeNull()
      expect(data).toEqual([])
      expect(b.notifications[0].read_at).toBeNull()
    })

    it('needs a signed-in user', async () => {
      const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
      expect((await anon.rpc('open_notification', { p_id: b.id() })).error.code).toBe('28000')
      expect((await anon.rpc('get_notifications')).error.code).toBe('28000')
    })
  })

  describe('get_notifications', () => {
    it('lists newest first and clamps the limit to 1..100', async () => {
      const first = await comment(bob, null, 'one')
      const second = await comment(cara, null, 'two')
      const asAlice = await clientFor(alice)
      expect((await mine(alice)).map((n) => n.comment_id)).toEqual([second.id, first.id])
      expect((await asAlice.rpc('get_notifications', { p_limit: 1 })).data.map((n) => n.comment_id)).toEqual([second.id])
      expect((await asAlice.rpc('get_notifications', { p_limit: 0 })).data).toHaveLength(1)
      expect((await asAlice.rpc('get_notifications', { p_limit: 1000 })).data).toHaveLength(2)
    })

    it('cuts the preview at 120 characters', async () => {
      await comment(bob, null, 'xy'.repeat(150))
      expect((await mine(alice))[0].preview).toHaveLength(120)
    })
  })

  describe('privileges and row level security', () => {
    it('lets you read only your own, and anon nothing', async () => {
      await comment(bob)
      const asAlice = await clientFor(alice)
      expect((await asAlice.from('notifications').select('id')).data).toHaveLength(1)
      expect((await (await clientFor(cara)).from('notifications').select('id')).data).toEqual([])
      const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
      expect((await anon.from('notifications').select('id')).error.code).toBe('42501')
    })

    it('lets you update only seen_at and read_at, and only on your own rows', async () => {
      await comment(bob)
      const id = b.notifications[0].id
      const stamp = new Date().toISOString()
      const asAlice = await clientFor(alice)

      expect((await asAlice.from('notifications').update({ seen_at: stamp }).eq('id', id).select('id')).data).toHaveLength(1)
      expect((await asAlice.from('notifications').update({ read_at: stamp }).eq('id', id)).error).toBeNull()
      expect(b.notifications[0]).toMatchObject({ seen_at: stamp, read_at: stamp })

      for (const patch of [{ recipient_id: cara.id }, { type: 'reply' }, { comment_id: b.id() }, { actor_id: alice.id }]) {
        expect((await asAlice.from('notifications').update(patch).eq('id', id)).error.code).toBe('42501')
      }
      // someone else's row: no error, nothing changes
      const asCara = await clientFor(cara)
      const res = await asCara.from('notifications').update({ read_at: null }).eq('id', id).select('id')
      expect(res.data).toEqual([])
      expect(b.notifications[0].read_at).toBe(stamp)
      const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
      expect((await anon.from('notifications').update({ read_at: null }).eq('id', id)).error.code).toBe('42501')
    })

    it('has no insert or delete for the app', async () => {
      await comment(bob)
      const asAlice = await clientFor(alice)
      const row = { recipient_id: alice.id, actor_id: bob.id, type: 'friend_request' }
      expect((await asAlice.from('notifications').insert(row)).error.code).toBe('42501')
      expect((await asAlice.from('notifications').delete().eq('id', b.notifications[0].id)).error.code).toBe('42501')
      expect(b.notifications).toHaveLength(1)
    })
  })
})

describe('get_review_feed', () => {
  const firstMovies = (n) => MOVIES.slice(0, n).map((m) => m.id)
  const DUNE = 'dune-part-two-2024'
  const INCEPTION = 'inception-2010'
  const feed = async (user, args = {}) => {
    const client = user ? await clientFor(user) : b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    return client.rpc('get_review_feed', { p_scope: 'everyone', p_sort: 'recent', p_limit: 20, p_offset: 0, ...args })
  }
  const bodies = (result) => result.data.map((row) => row.body)

  it('returns what a review card needs: author, movie, counts and dates', async () => {
    b.seedList(bob, [DUNE])
    const review = b.addReview(bob, DUNE, { body: 'Great', isSpoiler: true })
    b.addComment(cara, review)
    b.addComment(alice, review)

    const { data, error } = await feed(alice)

    expect(error).toBeNull()
    expect(data).toEqual([expect.objectContaining({
      id: review.id, user_id: bob.id, username: 'bob', movie_id: tmdb(DUNE), title: 'Dune: Part Two',
      body: 'Great', is_spoiler: true, comment_count: 2, score: null,
    })])
    expect(data[0].genres.length).toBeGreaterThan(0)
  })

  it('shows reviews from public profiles, yours, and friends\' private ones, but not strangers\' private ones', async () => {
    b.seedList(alice, [DUNE])
    b.seedList(bob, [DUNE])
    b.seedList(cara, [DUNE])
    b.addReview(alice, DUNE, { body: 'mine' })
    b.addReview(bob, DUNE, { body: 'public' })
    b.addReview(cara, DUNE, { body: 'private stranger' }) // cara is private in this file's setup
    expect(bodies(await feed(alice)).sort()).toEqual(['mine', 'public'])

    b.addFriendship(alice, cara, 'accepted')
    expect(bodies(await feed(alice)).sort()).toEqual(['mine', 'private stranger', 'public'])
  })

  it('shows a signed-out visitor only public profiles\' reviews', async () => {
    b.seedList(bob, [DUNE])
    b.seedList(cara, [DUNE])
    b.addReview(bob, DUNE, { body: 'public' })
    b.addReview(cara, DUNE, { body: 'private' })
    expect(bodies(await feed(null))).toEqual(['public'])
  })

  it('"friends" is accepted friends only, never yourself', async () => {
    b.seedList(alice, [DUNE])
    b.seedList(bob, [DUNE])
    b.seedList(cara, [DUNE])
    b.addReview(alice, DUNE, { body: 'mine' })
    b.addReview(bob, DUNE, { body: 'friend' })
    b.addReview(cara, DUNE, { body: 'pending' })
    b.addFriendship(alice, bob, 'accepted')
    b.addFriendship(alice, cara, 'pending')

    expect(bodies(await feed(alice, { p_scope: 'friends' }))).toEqual(['friend'])
    expect(bodies(await feed(null, { p_scope: 'friends' }))).toEqual([]) // logged out has no friends
  })

  it('sorts by newest first, or by most comments with the newest breaking ties', async () => {
    b.seedList(bob, [DUNE, INCEPTION, 'interstellar-2014'])
    const old = b.addReview(bob, DUNE, { body: 'old, busy', createdAt: '2026-01-01T00:00:00.000Z' })
    b.addReview(bob, INCEPTION, { body: 'middle, quiet', createdAt: '2026-02-01T00:00:00.000Z' })
    b.addReview(bob, 'interstellar-2014', { body: 'new, quiet', createdAt: '2026-03-01T00:00:00.000Z' })
    b.addComment(cara, old)
    b.addComment(alice, old)

    expect(bodies(await feed(alice))).toEqual(['new, quiet', 'middle, quiet', 'old, busy'])
    expect(bodies(await feed(alice, { p_sort: 'discussed' }))).toEqual(['old, busy', 'new, quiet', 'middle, quiet'])
  })

  it('pages with limit and offset, and caps the limit at 200', async () => {
    b.seedList(bob, firstMovies(5))
    firstMovies(5).forEach((id, i) => b.addReview(bob, id, { body: `r${i}`, createdAt: `2026-01-0${i + 1}T00:00:00.000Z` }))
    expect(bodies(await feed(alice, { p_limit: 2 }))).toEqual(['r4', 'r3'])
    expect(bodies(await feed(alice, { p_limit: 2, p_offset: 2 }))).toEqual(['r2', 'r1'])
    expect(bodies(await feed(alice, { p_limit: 2, p_offset: 4 }))).toEqual(['r0'])
    expect(bodies(await feed(alice, { p_limit: 5000 }))).toHaveLength(5)
    expect(bodies(await feed(alice, { p_limit: 0 }))).toHaveLength(1) // at least one
  })

  it('has a score only once the author has ranked 10 movies', async () => {
    b.seedList(bob, firstMovies(9))
    b.addReview(bob, firstMovies(9)[0], { body: 'nine ranked' })
    expect((await feed(alice)).data[0].score).toBeNull()

    b.seedList(bob, [firstMovies(10)[9]])
    const top = (await feed(alice)).data[0]
    expect(top.score).toBe(10) // their #1
  })

  it('refuses a scope or sort it does not know', async () => {
    expect((await feed(alice, { p_scope: 'nobody' })).error.code).toBe('22023')
    expect((await feed(alice, { p_sort: 'random' })).error.code).toBe('22023')
  })

  it('does not include a review once its movie is un-ranked', async () => {
    b.seedList(bob, [DUNE])
    b.addReview(bob, DUNE)
    const asBob = await clientFor(bob)
    await asBob.rpc('remove_ranking', { p_movie_id: tmdb(DUNE) })
    expect((await feed(alice)).data).toEqual([])
  })
})

describe('get_leaderboard', () => {
  it('scores a lone loved movie 8.0 and spreads several across 10 to 6', async () => {
    const client = await clientFor(bob)
    b.seedList(alice, ['inception-2010'])
    let rows = (await client.rpc('get_leaderboard', { p_period: 'weekly', p_category: 'highest', p_limit: 10 })).data
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ score: 8, rankers: 1, rank: 1 })

    b.seedList(bob, ['interstellar-2014', 'the-dark-knight-2008'])
    rows = (await client.rpc('get_leaderboard', { p_period: 'weekly', p_category: 'highest', p_limit: 10 })).data
    const score = (id) => rows.find((r) => r.movie_id === tmdb(id)).score
    expect(score('interstellar-2014')).toBe(10)
    expect(score('the-dark-knight-2008')).toBe(6)
  })

  it('keeps okay and meh in their own score bands', async () => {
    const client = await clientFor(bob)
    b.seedList(alice, [
      { movie: 'inception-2010', category: 'meh' },
      { movie: 'interstellar-2014', category: 'okay' },
    ])
    const rows = (await client.rpc('get_leaderboard', { p_period: 'weekly', p_category: 'highest', p_limit: 10 })).data
    const score = (id) => rows.find((r) => r.movie_id === tmdb(id)).score
    expect(score('interstellar-2014')).toBeGreaterThanOrEqual(4)
    expect(score('interstellar-2014')).toBeLessThanOrEqual(5.9)
    expect(score('inception-2010')).toBeLessThanOrEqual(3.9)
  })

  it('counts a movie only in the window where it was first ranked', async () => {
    const client = await clientFor(bob)
    b.seedList(alice, [
      { movie: 'inception-2010', createdAt: b.daysAgo(3) },
      { movie: 'interstellar-2014', createdAt: b.daysAgo(15) },
      { movie: 'the-dark-knight-2008', createdAt: b.daysAgo(60) },
    ])
    const titles = async (period) =>
      (await client.rpc('get_leaderboard', { p_period: period, p_category: 'highest', p_limit: 10 })).data.map((r) => r.title)
    expect(await titles('weekly')).toEqual([b.catalog('inception-2010').title])
    expect((await titles('monthly')).sort()).toEqual([b.catalog('inception-2010').title, b.catalog('interstellar-2014').title].sort())
  })

  it('sorts "watched" by number of rankers and "highest" by score', async () => {
    const client = await clientFor(cara)
    b.seedList(alice, ['inception-2010', 'interstellar-2014'])
    b.seedList(bob, ['interstellar-2014'])
    const first = async (category) =>
      (await client.rpc('get_leaderboard', { p_period: 'weekly', p_category: category, p_limit: 10 })).data[0].title
    expect(await first('watched')).toBe(b.catalog('interstellar-2014').title)
    expect(await first('highest')).toBe(b.catalog('inception-2010').title)
  })

  it('limits the result and numbers the rows', async () => {
    const client = await clientFor(cara)
    b.seedList(alice, ['inception-2010', 'interstellar-2014', 'the-dark-knight-2008'])
    const rows = (await client.rpc('get_leaderboard', { p_period: 'weekly', p_category: 'highest', p_limit: 2 })).data
    expect(rows.map((r) => r.rank)).toEqual([1, 2])
  })
})

describe('auth', () => {
  it('signs up with a username, creating the profile', async () => {
    const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY)
    const { data, error } = await client.auth.signUp({ email: 'new@example.com', password: 'longenough', options: { data: { username: 'newbie' } } })
    expect(error).toBeNull()
    expect(data.session).not.toBeNull()
    expect(b.profiles.find((p) => p.username === 'newbie')).toMatchObject({ bio: null, pronouns: null, is_public: true })
  })

  it('fails the whole sign-up when the username is taken (any capitalization)', async () => {
    const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY)
    const { error } = await client.auth.signUp({ email: 'x@example.com', password: 'longenough', options: { data: { username: 'ALICE' } } })
    expect(error.message).toMatch(/database error saving new user/i)
    expect(b.users.some((u) => u.email === 'x@example.com')).toBe(false)
  })

  it('refuses a used email, or hides it when configured to', async () => {
    const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY)
    const attempt = () => client.auth.signUp({ email: alice.email, password: 'longenough', options: { data: { username: 'another' } } })
    expect((await attempt()).error.message).toMatch(/already registered/i)
    b.hideExistingEmails = true
    expect((await attempt()).data.user.identities).toEqual([])
  })

  it('withholds the session until the email is confirmed, when confirmation is on', async () => {
    b.confirmEmails = true
    const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY)
    const { data } = await client.auth.signUp({ email: 'new@example.com', password: 'longenough', options: { data: { username: 'newbie' } } })
    expect(data.session).toBeNull()
    const login = await client.auth.signInWithPassword({ email: 'new@example.com', password: 'longenough' })
    expect(login.error.message).toMatch(/not confirmed/i)
  })

  it('rejects a wrong password with a 400, like Supabase', async () => {
    const client = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    const { error } = await client.auth.signInWithPassword({ email: alice.email, password: 'nope' })
    expect(error).toMatchObject({ status: 400 })
  })

  it('answers "JWT expired" once the server stops accepting a token', async () => {
    const client = await clientFor(alice)
    b.invalidateTokens(alice)
    expect((await save(client, 'inception-2010', 'loved', 0)).error.message).toMatch(/jwt expired/i)
    expect((await client.from('profiles').select('id')).error.message).toMatch(/jwt expired/i)
  })
})

describe('failure injection and holds', () => {
  it('fails a call the given number of times, then recovers', async () => {
    const client = await clientFor(alice)
    b.failRpc('save_ranking', 'boom', { times: 1 })
    expect((await save(client, 'inception-2010', 'loved', 0)).error.message).toBe('boom')
    expect((await save(client, 'inception-2010', 'loved', 0)).error).toBeNull()
  })

  it('can limit a failure to the query that selects certain columns', async () => {
    const client = await clientFor(alice)
    b.failQuery('rankings', 'select', 'boom', { times: 1, cols: /movies\(/ })
    expect((await client.from('rankings').select('movie_id, updated_at')).error).toBeNull() // other query: untouched
    expect((await client.from('rankings').select('movie_id, movies(title)')).error.message).toBe('boom')
    expect((await client.from('rankings').select('movie_id, movies(title)')).error).toBeNull() // used up
  })

  it('records when a request has been answered, as well as when it started', async () => {
    vi.stubEnv('TMDB_READ_TOKEN', TMDB_TOKEN)
    b.failApi('GET /api/health', { status: 503, body: { error: 'down' } }, { times: 1 })
    const pending = b.fetch('/api/health')
    expect(b.callsTo('fetch:GET /api/health')).toHaveLength(1)
    await pending
    expect(b.callsTo('fetched:GET /api/health').map((c) => c.args)).toEqual([{ status: 503 }])
    b.failApi('GET /api/health', { network: true }, { times: 1 })
    await expect(b.fetch('/api/health')).rejects.toThrow('Failed to fetch')
    expect(b.callsTo('fetched:GET /api/health').map((c) => c.args)).toEqual([{ status: 503 }, { status: null }])
  })

  it('pauses a call until it is released', async () => {
    const client = await clientFor(alice)
    const gate = b.hold('rpc:get_friendships')
    let done = false
    const pending = client.rpc('get_friendships').then(() => { done = true })
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toBe(false)
    gate.release()
    await pending
    expect(done).toBe(true)
  })

  it('records what was called', async () => {
    const client = await clientFor(alice)
    await client.rpc('get_friendships')
    expect(b.callsTo('rpc:get_friendships')).toHaveLength(1)
  })
})

describe('network', () => {
  beforeEach(() => {
    vi.stubEnv('TMDB_READ_TOKEN', TMDB_TOKEN)
  })

  it('runs the real API handlers behind /api/*', async () => {
    const res = await b.fetch('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ tmdbConfigured: true })
  })

  it('answers 404 for routes that don\'t exist', async () => {
    expect((await b.fetch('/api/nope')).status).toBe(404)
  })

  it('can fail a request with a status or like a dropped connection', async () => {
    b.failApi('GET /api/health', { status: 503, body: { error: 'down' } }, { times: 1 })
    expect((await b.fetch('/api/health')).status).toBe(503)
    b.failApi('GET /api/health', { network: true }, { times: 1 })
    await expect(b.fetch('/api/health')).rejects.toThrow('Failed to fetch')
  })
})

describe('OMDb, external ids and the ratings cache', () => {
  const omdb = async (imdbId, key = OMDB_KEY) => {
    const res = await b.fetch(`https://www.omdbapi.com/?i=${imdbId}&apikey=${key}`)
    return { status: res.status, body: await res.json() }
  }
  const tmdbGet = async (path) => {
    const res = await b.fetch(`https://api.themoviedb.org/3${path}`, { headers: { Authorization: `Bearer ${TMDB_TOKEN}` } })
    return { status: res.status, body: await res.json() }
  }

  it('answers with the scores it was given, written the way OMDb writes them', async () => {
    b.addOmdbScores('tt0000001', { imdb: 8.1, votes: 1234567, rt: 91 })
    const { status, body } = await omdb('tt0000001')

    expect(status).toBe(200)
    expect(body).toMatchObject({ Response: 'True', imdbRating: '8.1', imdbVotes: '1,234,567' })
    expect(body.Ratings).toContainEqual({ Source: 'Rotten Tomatoes', Value: '91%' })
  })

  it('writes "N/A" and leaves out Rotten Tomatoes for scores it doesn\'t have', async () => {
    b.addOmdbScores('tt0000002', { imdb: null, votes: null, rt: null })
    const { body } = await omdb('tt0000002')

    expect(body).toMatchObject({ imdbRating: 'N/A', imdbVotes: 'N/A' })
    expect(body.Ratings.some((r) => r.Source === 'Rotten Tomatoes')).toBe(false)
  })

  it('says "Incorrect IMDb ID." for an id it doesn\'t know', async () => {
    expect((await omdb('tt9999999')).body).toEqual({ Response: 'False', Error: 'Incorrect IMDb ID.' })
  })

  it('refuses a wrong key and a used-up daily limit with HTTP 401, and can be down', async () => {
    b.addOmdbScores('tt0000001')
    expect(await omdb('tt0000001', 'wrong')).toEqual({ status: 401, body: { Response: 'False', Error: 'Invalid API key!' } })

    b.omdb.limitReached = true
    expect(await omdb('tt0000001')).toEqual({ status: 401, body: { Response: 'False', Error: 'Request limit reached!' } })

    b.omdb.limitReached = false
    b.omdb.down = true
    expect((await omdb('tt0000001')).status).toBe(503)
  })

  it('gives TMDb\'s IMDb id for a TMDb-only movie, a catalog movie, and 404 for neither', async () => {
    b.addTmdbMovie({ id: 777001, title: 'Has Id', imdb_id: 'tt7770001' })
    b.addTmdbMovie({ id: 777002, title: 'No Id' })
    const dune = b.catalog('dune-part-two-2024')

    expect((await tmdbGet('/movie/777001/external_ids')).body).toEqual({ id: 777001, imdb_id: 'tt7770001' })
    expect((await tmdbGet('/movie/777002/external_ids')).body).toEqual({ id: 777002, imdb_id: null })
    expect((await tmdbGet(`/movie/${dune.tmdb_id}/external_ids`)).body.imdb_id).toBe(dune.imdb_id)
    expect((await tmdbGet('/movie/1/external_ids')).status).toBe(404)
  })

  it('keeps movie_ratings from the browser, but lets the service role read and upsert it', async () => {
    const row = { tmdb_id: 777001, imdb_id: 'tt7770001', imdb: 7.5, imdb_votes: 1000, rt: 80, checked_at: new Date().toISOString() }
    const admin = b.createClient(SUPABASE_URL, SERVICE_KEY)
    expect((await admin.from('movie_ratings').upsert(row, { onConflict: 'tmdb_id' }).select().single()).data).toMatchObject({ imdb: 7.5 })
    await admin.from('movie_ratings').upsert({ ...row, imdb: 8.0 }, { onConflict: 'tmdb_id' })
    expect(b.movie_ratings).toHaveLength(1)
    expect(b.movie_ratings[0].imdb).toBe(8)

    const browser = await clientFor(alice)
    expect((await browser.from('movie_ratings').select('*')).data).toEqual([])
    expect((await browser.from('movie_ratings').upsert(row, { onConflict: 'tmdb_id' })).error.code).toBe('42501')
  })

  it('keeps the daily OMDb budget from the browser, and counts lookups for the service role', async () => {
    const browser = await clientFor(alice)
    expect((await browser.rpc('claim_omdb_call', { p_limit: 900 })).error.code).toBe('42501')

    const admin = b.createClient(SUPABASE_URL, SERVICE_KEY)
    expect((await admin.rpc('claim_omdb_call', { p_limit: 2 })).data).toBe(true)
    expect((await admin.rpc('claim_omdb_call', { p_limit: 2 })).data).toBe(true)
    expect((await admin.rpc('claim_omdb_call', { p_limit: 2 })).data).toBe(false)
    expect(b.omdbUsageToday()).toBe(2)
    expect((await admin.rpc('claim_omdb_call', { p_limit: 0 })).data).toBe(false)
  })

  it('passes the headers a handler sets back with the response', async () => {
    vi.stubEnv('TMDB_READ_TOKEN', TMDB_TOKEN)
    vi.stubEnv('SUPABASE_URL', SUPABASE_URL)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY)
    vi.stubEnv('OMDB_API_KEY', OMDB_KEY)
    globalThis.__sceneit = { backend: b }
    vi.stubGlobal('fetch', b.fetch)
    b.addTmdbMovie({ id: 777003, title: 'Cacheable', imdb_id: 'tt7770003' })
    b.addOmdbScores('tt7770003')

    const res = await b.fetch('/api/movies/ratings?id=777003')

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=86400/)
  })
})

describe('moderation v2: report cooldown, totals, hidden-content notifications (20261120000000_moderation_v2_reports.sql)', () => {
  const DUNE = 'dune-part-two-2024'
  let dan
  let mod
  let review // alice's review of Dune
  let comment // cara's comment on it

  beforeEach(() => {
    dan = b.addUser({ username: 'dan' })
    mod = b.addUser({ username: 'mod', is_moderator: true })
    b.profileOf(cara).is_public = true
    b.seedList(alice, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Original review' })
    comment = b.addComment(cara, review, { body: 'A comment' })
  })

  const asMod = () => clientFor(mod)
  const act = async (action, type, id, reason = null) =>
    (await asMod()).rpc('moderate_content', { p_target_type: type, p_target_id: id, p_action: action, p_reason: reason })
  const report = async (user, type = 'review', id = review.id, reason = 'Rude') =>
    (await clientFor(user)).from('reports').insert({ reporter_id: user.id, target_type: type, target_id: id, reason })
  const notices = async (user) => (await (await clientFor(user)).rpc('get_notifications')).data
  const hiddenNotices = async (user) => (await notices(user)).filter((n) => n.type === 'content_hidden')

  describe('report cooldown', () => {
    it('refuses a new report for a day after a dismissal, then allows it', async () => {
      expect((await report(bob)).error).toBeNull()
      await act('dismiss', 'review', review.id)
      expect((await report(bob)).error).toMatchObject({ message: 'report_cooldown', code: 'P0001' })
      b.advanceTime(REPORT_COOLDOWN_MS - 60 * 1000)
      expect((await report(bob)).error?.message).toBe('report_cooldown')
      b.advanceTime(2 * 60 * 1000)
      expect((await report(bob)).error).toBeNull()
      expect(b.reports.map((r) => r.status)).toEqual(['dismissed', 'open'])
    })

    it('counts from when the report was resolved, not from when it was filed', async () => {
      await report(bob)
      b.advanceTime(3 * REPORT_COOLDOWN_MS) // sat in the queue for three days
      await act('dismiss', 'review', review.id)
      expect((await report(bob)).error?.message).toBe('report_cooldown')
    })

    it('also applies after a hide that was restored', async () => {
      await report(bob)
      await act('hide', 'review', review.id)
      await act('restore', 'review', review.id)
      expect((await report(bob)).error?.message).toBe('report_cooldown')
      b.advanceTime(REPORT_COOLDOWN_MS + 1000)
      expect((await report(bob)).error).toBeNull()
    })

    it('still refuses a second OPEN report from the same person, as a unique violation', async () => {
      expect((await report(bob)).error).toBeNull()
      expect((await report(bob, 'review', review.id, 'Again')).error?.code).toBe('23505')
      expect(b.reports).toHaveLength(1)
    })

    it('is per person and per post', async () => {
      await report(bob)
      await act('dismiss', 'review', review.id)
      expect((await report(dan)).error).toBeNull() // someone else
      expect((await report(bob, 'comment', comment.id)).error).toBeNull() // another post
    })

    it('does not let you find out about somebody else being on cooldown', async () => {
      await report(dan)
      await act('dismiss', 'review', review.id)
      const probe = await (await clientFor(bob)).from('reports').insert({ reporter_id: dan.id, target_type: 'review', target_id: review.id, reason: 'x' })
      expect(probe.error?.code).toBe('42501') // the usual "not as yourself" refusal, not report_cooldown
    })

    it('still refuses your own post before anything else', async () => {
      expect((await report(alice)).error?.message).toBe('cannot_report_self')
    })
  })

  describe('get_reports totals', () => {
    it('counts every report ever filed and the distinct people, after report, dismiss, re-report', async () => {
      await report(bob)
      await report(dan)
      await act('dismiss', 'review', review.id)
      b.advanceTime(REPORT_COOLDOWN_MS + 1000)
      await report(bob, 'review', review.id, 'Still bad')
      const client = await asMod()

      const open = (await client.rpc('get_reports', { p_status: 'open' })).data
      expect(open).toHaveLength(1)
      expect(open[0]).toMatchObject({ report_count: 1, total_report_count: 3, total_reporter_count: 2 })
      const resolved = (await client.rpc('get_reports', { p_status: 'resolved' })).data
      expect(resolved[0]).toMatchObject({ report_count: 2, total_report_count: 3, total_reporter_count: 2 })
    })

    it('equal the card counts when nothing was reported again', async () => {
      await report(bob, 'comment', comment.id)
      await report(dan, 'comment', comment.id)
      const [row] = (await (await asMod()).rpc('get_reports')).data
      expect(row).toMatchObject({ report_count: 2, total_report_count: 2, total_reporter_count: 2 })
    })

    it('has fewer reporters than reports when one person reported twice', async () => {
      await report(bob)
      await act('dismiss', 'review', review.id)
      b.advanceTime(REPORT_COOLDOWN_MS + 1000)
      await report(bob)
      await act('dismiss', 'review', review.id)
      const [row] = (await (await asMod()).rpc('get_reports', { p_status: 'dismissed' })).data
      expect(row).toMatchObject({ report_count: 2, total_report_count: 2, total_reporter_count: 1 })
    })

    it('does not mix up different targets', async () => {
      await report(bob)
      await report(bob, 'comment', comment.id)
      const rows = (await (await asMod()).rpc('get_reports')).data
      expect(rows.map((r) => r.total_report_count)).toEqual([1, 1])
    })
  })

  describe('content_hidden notifications', () => {
    it('hiding a review tells its author once, with no actor, and shows the reason', async () => {
      await act('hide', 'review', review.id, 'Off topic')
      const list = await hiddenNotices(alice)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({
        type: 'content_hidden',
        actor_username: null,
        review_id: review.id,
        comment_id: null,
        preview: 'Off topic',
        available: true, // hidden, but its author can open it
        review_author_username: 'alice',
        movie_title: b.catalog(DUNE).title,
      })
      expect(b.notifications.find((n) => n.type === 'content_hidden').actor_id).toBeNull()
      // Nobody else hears about it, and the moderator is not named anywhere.
      expect(await hiddenNotices(bob)).toEqual([])
      expect(JSON.stringify(list)).not.toContain(mod.id)
      expect(JSON.stringify(list)).not.toContain('mod"')
    })

    it('hiding a comment tells the comment author, pointing at the comment', async () => {
      await act('hide', 'comment', comment.id)
      const [notice] = await hiddenNotices(cara)
      expect(notice).toMatchObject({ review_id: review.id, comment_id: comment.id, preview: null, available: true, review_author_username: 'alice' })
      expect(await hiddenNotices(alice)).toEqual([]) // the review's author isn't told about someone else's comment
    })

    it('tells nobody when the moderator hides their own post', async () => {
      b.seedList(mod, [DUNE])
      const own = b.addReview(mod, DUNE, { body: 'Mine' })
      const ownComment = b.addComment(mod, review, { body: 'Mine too' })
      await act('hide', 'review', own.id)
      await act('hide', 'comment', ownComment.id)
      expect(b.notifications.filter((n) => n.type === 'content_hidden')).toEqual([])
    })

    it('does not notify again when something already hidden is hidden again, and shows the new reason', async () => {
      await act('hide', 'review', review.id, 'First')
      await act('hide', 'review', review.id, 'Second')
      const list = await hiddenNotices(alice)
      expect(list).toHaveLength(1)
      expect(list[0].preview).toBe('Second')
    })

    it('restoring deletes it, and only for that post', async () => {
      await act('hide', 'review', review.id)
      await act('hide', 'comment', comment.id)
      await act('restore', 'review', review.id)
      expect(await hiddenNotices(alice)).toEqual([])
      expect(await hiddenNotices(cara)).toHaveLength(1)
      await act('restore', 'comment', comment.id)
      expect(await hiddenNotices(cara)).toEqual([])
      // Hiding it again tells them again.
      await act('hide', 'review', review.id)
      expect(await hiddenNotices(alice)).toHaveLength(1)
    })

    it('stays available while the post exists, hidden or not, and is gone once the author deletes it', async () => {
      await act('hide', 'review', review.id)
      const [before] = await hiddenNotices(alice)
      expect(before.available).toBe(true)
      const opened = (await (await clientFor(alice)).rpc('open_notification', { p_id: before.id })).data[0]
      expect(opened).toMatchObject({ available: true, type: 'content_hidden', review_id: review.id, comment_id: null, review_author_username: 'alice' })

      expect((await (await clientFor(alice)).from('reviews').delete().eq('id', review.id)).error).toBeNull()
      const [after] = await hiddenNotices(alice)
      expect(after).toMatchObject({ available: false, preview: null })
      expect((await (await clientFor(alice)).rpc('open_notification', { p_id: after.id })).data[0].available).toBe(false)
    })

    it('for a comment, is gone once the comment is deleted', async () => {
      await act('hide', 'comment', comment.id, 'Rude')
      expect((await (await clientFor(cara)).from('review_comments').delete().eq('id', comment.id)).error).toBeNull()
      expect((await hiddenNotices(cara))[0]).toMatchObject({ available: false, preview: null })
    })

    it('does not break the older notification types (the actor join is a left join)', async () => {
      b.addComment(bob, review, { body: 'Nice' })
      await act('hide', 'review', review.id)
      const list = await notices(alice)
      expect(list.map((n) => [n.type, n.actor_username])).toEqual(expect.arrayContaining([['comment', 'bob'], ['content_hidden', null]]))
      expect(list.find((n) => n.type === 'comment')).toMatchObject({ available: false }) // the review is hidden now
    })

    it('is not something a user can create or change through the API', async () => {
      await act('hide', 'review', review.id)
      const asAlice = await clientFor(alice)
      expect((await asAlice.from('notifications').update({ type: 'comment' }).eq('type', 'content_hidden')).error?.code).toBe('42501')
      expect((await asAlice.from('notifications').insert({ recipient_id: alice.id, type: 'content_hidden', review_id: review.id })).error).toBeTruthy()
    })
  })
})

describe('rate limits (20261121000000_rate_limits.sql)', () => {
  const DUNE = 'dune-part-two-2024'
  const SECOND = 1000
  const DAY = 24 * 60 * 60 * 1000
  let dan
  let review // alice's review of Dune
  let targets // 40 comments by dan, so bob can file many different open reports

  beforeEach(() => {
    dan = b.addUser({ username: 'dan' })
    b.seedList(alice, [DUNE])
    b.seedList(bob, [DUNE])
    review = b.addReview(alice, DUNE, { body: 'Original review' })
    targets = Array.from({ length: 40 }, (_, i) => b.addComment(dan, review, { body: `Dan ${i}` }))
  })

  // One new post of each kind, as `user`. Returns the insert's { error }.
  // A review is unique per movie, so it is deleted right after (which must not
  // reset anything, see below); a report goes on a different comment each time.
  let n = 0
  const post = {
    report: async (client, user) => client.from('reports').insert({ reporter_id: user.id, target_type: 'comment', target_id: targets[(n += 1) % targets.length].id, reason: 'Rude' }),
    comment: async (client, user) => client.from('review_comments').insert({ review_id: review.id, user_id: user.id, body: 'Hello' }),
    review: async (client, user) => {
      const made = await client.from('reviews').insert({ user_id: user.id, movie_id: tmdb(DUNE), body: 'Mine' })
      if (!made.error) expect((await client.from('reviews').delete().eq('user_id', user.id)).error).toBeNull()
      return made
    },
  }
  const kinds = ['report', 'comment', 'review']
  const refused = (result) => expect(result.error).toMatchObject({ message: 'rate_limited', code: 'P0001' })

  beforeEach(() => { n = 0 })

  describe.each(kinds)('%s', (kind) => {
    const limit = RATE_LIMITS[kind]

    it('refuses the one after the burst limit, and works again once the window has passed', async () => {
      const client = await clientFor(bob)
      for (let i = 0; i < limit.burst; i += 1) expect((await post[kind](client, bob)).error).toBeNull()
      refused(await post[kind](client, bob)) // the 11th (or 21st)
      b.advanceTime(limit.burstMs - 5 * SECOND)
      refused(await post[kind](client, bob)) // not yet
      b.advanceTime(10 * SECOND)
      expect((await post[kind](client, bob)).error).toBeNull()
    })

    it('refuses the one after the daily cap, even when spaced out under the burst limit', async () => {
      const client = await clientFor(bob)
      const gap = (limit.burstMs / limit.burst) * 2 // never more than half the burst limit in a window
      for (let i = 0; i < limit.daily; i += 1) {
        expect((await post[kind](client, bob)).error, `post ${i + 1}`).toBeNull()
        b.advanceTime(gap)
      }
      refused(await post[kind](client, bob)) // the burst window is empty by now: this is the daily cap
      b.advanceTime(DAY)
      expect((await post[kind](client, bob)).error).toBeNull()
    })

    it("is per person: someone else isn't affected by bob hitting the limit", async () => {
      b.seedList(cara, [DUNE])
      b.profileOf(cara).is_public = true
      const asBob = await clientFor(bob)
      for (let i = 0; i < limit.burst; i += 1) await post[kind](asBob, bob)
      refused(await post[kind](asBob, bob))
      expect((await post[kind](await clientFor(cara), cara)).error).toBeNull()
    })

    it('counts a post that was refused for another reason as nothing', async () => {
      const client = await clientFor(bob)
      // Someone else's reporter_id / user_id: the insert policy refuses it.
      const bad = {
        report: () => client.from('reports').insert({ reporter_id: alice.id, target_type: 'comment', target_id: targets[0].id, reason: 'x' }),
        comment: () => client.from('review_comments').insert({ review_id: review.id, user_id: alice.id, body: 'x' }),
        review: () => client.from('reviews').insert({ user_id: alice.id, movie_id: tmdb(DUNE), body: 'x' }),
      }[kind]
      expect((await bad()).error.code).toBe('42501')
      expect(b.rate_limit_events).toEqual([])
    })
  })

  it('does not reset when posts are deleted', async () => {
    const client = await clientFor(bob)
    for (let i = 0; i < RATE_LIMITS.comment.burst; i += 1) expect((await post.comment(client, bob)).error).toBeNull()
    expect((await client.from('review_comments').delete().eq('user_id', bob.id)).error).toBeNull()
    expect(b.review_comments.filter((c) => c.user_id === bob.id)).toEqual([])
    refused(await post.comment(client, bob))
  })

  it('does not count edits, and edits still work when you are limited', async () => {
    const client = await clientFor(bob)
    const made = await client.from('review_comments').insert({ review_id: review.id, user_id: bob.id, body: 'First' }).select('id').single()
    for (let i = 0; i < 30; i += 1) {
      expect((await client.from('review_comments').update({ body: `Edit ${i}` }).eq('id', made.data.id)).error).toBeNull()
    }
    expect(b.rate_limit_events).toHaveLength(1)

    b.useUpRateLimit(bob, 'comment')
    refused(await post.comment(client, bob))
    expect((await client.from('review_comments').update({ body: 'Still editable' }).eq('id', made.data.id)).error).toBeNull()
  })

  it('replies count as comments', async () => {
    const client = await clientFor(bob)
    for (let i = 0; i < RATE_LIMITS.comment.burst; i += 1) {
      expect((await client.from('review_comments').insert({ review_id: review.id, user_id: bob.id, parent_id: targets[0].id, body: 'Reply' })).error).toBeNull()
    }
    refused(await post.comment(client, bob))
  })

  it('has a limit per kind: using up comments leaves reports alone', async () => {
    b.useUpRateLimit(bob, 'comment')
    const client = await clientFor(bob)
    refused(await post.comment(client, bob))
    expect((await post.report(client, bob)).error).toBeNull()
  })

  it('refuses before the text check, so spam is rejected cheaply', async () => {
    b.useUpRateLimit(bob, 'comment')
    const client = await clientFor(bob)
    refused(await client.from('review_comments').insert({ review_id: review.id, user_id: bob.id, body: 'kill yourself' }))
    b.advanceTime(2 * 60 * SECOND)
    expect((await client.from('review_comments').insert({ review_id: review.id, user_id: bob.id, body: 'kill yourself' })).error?.message).toBe('content_flagged')
    expect(b.rate_limit_events.filter((e) => e.user_id === bob.id && e.kind === 'comment')).toHaveLength(RATE_LIMITS.comment.burst) // the flagged one wasn't counted
  })

  it('refuses before the report cooldown and snapshot checks too', async () => {
    const client = await clientFor(bob)
    b.useUpRateLimit(bob, 'report')
    // Your own post would be cannot_report_self; limited people hear about the limit first.
    refused(await client.from('reports').insert({ reporter_id: bob.id, target_type: 'review', target_id: b.addReview(bob, DUNE).id, reason: 'x' }))
  })

  it('cannot be read or written through the API, by anyone', async () => {
    b.useUpRateLimit(bob, 'comment', 1)
    for (const client of [await clientFor(bob), b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })]) {
      expect((await client.from('rate_limit_events').select('*')).error?.code).toBe('42501')
      expect((await client.from('rate_limit_events').insert({ user_id: bob.id, kind: 'comment' })).error?.code).toBe('42501')
      expect((await client.from('rate_limit_events').delete().eq('user_id', bob.id)).error?.code).toBe('42501')
      expect((await client.from('rate_limit_events').update({ kind: 'report' }).eq('user_id', bob.id)).error?.code).toBe('42501')
    }
    expect(b.rate_limit_events).toHaveLength(1)
  })

  it('cleans up events older than a day as the person posts', async () => {
    const client = await clientFor(bob)
    await post.comment(client, bob)
    b.advanceTime(DAY + SECOND)
    await post.comment(client, bob)
    expect(b.rate_limit_events).toHaveLength(1)
  })
})

describe('watched with on profiles (20261202040000_watched_with_profiles.sql)', () => {
  const DUNE = 'dune-part-two-2024'
  const MATRIX = 'the-matrix-1999'
  const rows = async (client, user) => (await client.rpc('get_watched_with_for_user', { p_user_id: user.id })).data
  const pairs = (data) => data.map((r) => [r.title, r.friend_username])

  beforeEach(() => {
    b.addFriendship(alice, bob)
    b.seedList(alice, [DUNE, MATRIX])
    b.seedList(bob, [DUNE])
  })

  it("shows a tag on both people's profiles, with the movie's details", async () => {
    b.setWatchedWith(alice.id, tmdb(DUNE), [bob.id])
    const client = await clientFor(bob)
    expect(pairs(await rows(client, alice))).toEqual([[b.catalog(DUNE).title, 'bob']])
    expect(pairs(await rows(client, bob))).toEqual([[b.catalog(DUNE).title, 'alice']])
    expect((await rows(client, bob))[0]).toMatchObject({ movie_id: tmdb(DUNE), friend_id: alice.id, poster_path: expect.anything(), tagged_at: expect.any(String) })
  })

  it('newest first, and one row when both tagged each other on the same movie', async () => {
    b.setWatchedWith(alice.id, tmdb(DUNE), [bob.id])
    b.advanceTime(1000)
    b.setWatchedWith(bob.id, tmdb(DUNE), [alice.id])
    b.advanceTime(1000)
    b.setWatchedWith(alice.id, tmdb(MATRIX), [bob.id])
    const data = await rows(await clientFor(alice), alice)
    expect(pairs(data)).toEqual([[b.catalog(MATRIX).title, 'bob'], [b.catalog(DUNE).title, 'bob']])
  })

  it('leaves out removed tags, unfriended pairs and unranked movies', async () => {
    b.setWatchedWith(alice.id, tmdb(DUNE), [bob.id])
    b.setWatchedWith(alice.id, tmdb(MATRIX), [bob.id])
    b.removeMyWatchedWith(bob.id, alice.id, tmdb(MATRIX))
    const client = await clientFor(alice)
    expect(pairs(await rows(client, alice))).toEqual([[b.catalog(DUNE).title, 'bob']])
    b.friendships = []
    expect(await rows(client, alice)).toEqual([])
  })

  it("never shows a private person's movies to someone who can't see them", async () => {
    b.addFriendship(alice, cara) // cara is private
    b.setWatchedWith(alice.id, tmdb(DUNE), [cara.id])
    const stranger = b.addUser({ username: 'zed' })
    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    expect(await rows(await clientFor(stranger), alice)).toEqual([])
    expect((await anon.rpc('get_watched_with_for_user', { p_user_id: alice.id })).data).toEqual([])
    expect(pairs(await rows(await clientFor(cara), alice))).toEqual([[b.catalog(DUNE).title, 'cara']])
  })

  it('anyone may call it (public profiles can be read logged out)', async () => {
    b.setWatchedWith(alice.id, tmdb(DUNE), [bob.id])
    const anon = b.createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })
    expect(pairs((await anon.rpc('get_watched_with_for_user', { p_user_id: alice.id })).data)).toEqual([[b.catalog(DUNE).title, 'bob']])
  })

  it('watched_with notifications carry the movie id; other kinds carry null', async () => {
    b.setWatchedWith(alice.id, tmdb(DUNE), [bob.id])
    const client = await clientFor(bob)
    const [note] = (await client.rpc('get_notifications')).data
    expect(note).toMatchObject({ type: 'watched_with', movie_id: tmdb(DUNE), review_id: null })
    const { data } = await client.rpc('open_notification', { p_id: note.id })
    expect(data).toEqual([expect.objectContaining({ available: true, movie_id: tmdb(DUNE), review_author_username: 'alice' })])
    b.removeMyWatchedWith(bob.id, alice.id, tmdb(DUNE))
    expect((await client.rpc('open_notification', { p_id: note.id })).data).toEqual([expect.objectContaining({ available: false, movie_id: null })])
  })
})
