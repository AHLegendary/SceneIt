import { describe, it, expect } from 'vitest'
import { blendHref, communityHref, parseHash, reviewCommentHref, reviewHref, userHref, userListHref, userWatchedWithHref, DEFAULT_PAGE } from '../../src/lib/route.js'

describe('parseHash', () => {
  it('reads a sidebar page', () => {
    expect(parseHash('#/my-list')).toEqual({ page: 'my-list', username: null })
    expect(parseHash('#/friends')).toEqual({ page: 'friends', username: null })
  })
  it("reads another user's profile", () => {
    expect(parseHash('#/u/reil_99')).toEqual({ page: 'user', username: 'reil_99' })
  })
  it("reads another user's full list", () => {
    expect(parseHash('#/u/reil_99/my-list')).toEqual({ page: 'user-list', username: 'reil_99' })
    expect(parseHash('#/u/reil_99/watchlist')).toEqual({ page: 'user-watchlist', username: 'reil_99' })
    expect(parseHash('#/watchlist')).toEqual({ page: 'watchlist', username: null })
  })
  it('decodes the username', () => {
    expect(parseHash('#/u/a%5Fb')).toEqual({ page: 'user', username: 'a_b' })
    expect(parseHash('#/u/a%5Fb/my-list')).toEqual({ page: 'user-list', username: 'a_b' })
  })
  it('falls back to the default page for unknown or empty hashes', () => {
    expect(parseHash('')).toEqual({ page: DEFAULT_PAGE, username: null })
    expect(parseHash('#/nope')).toEqual({ page: DEFAULT_PAGE, username: null })
    expect(parseHash(undefined)).toEqual({ page: DEFAULT_PAGE, username: null })
  })
  it('does not treat "user", "user-list", or malformed paths as pages', () => {
    expect(parseHash('#/user').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/user-list').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/user-watchlist').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u//watchlist').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/a/b').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/other').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u//my-list').page).toBe(DEFAULT_PAGE)
  })
  it('falls back on a malformed encoding instead of throwing', () => {
    expect(parseHash('#/u/%E0%A4%A')).toEqual({ page: DEFAULT_PAGE, username: null })
    expect(parseHash('#/u/%E0%A4%A/my-list')).toEqual({ page: DEFAULT_PAGE, username: null })
  })
})

describe('Movie Blend routes', () => {
  it('reads the blends tab', () => {
    expect(parseHash('#/blends')).toEqual({ page: 'blends', username: null })
  })
  it('reads one blend, and blendHref builds a link it reads back', () => {
    expect(parseHash('#/moderation')).toEqual({ page: 'moderation', username: null })
    expect(parseHash('#/moderation/x').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/blends/abc')).toEqual({ page: 'blend', username: null, blendId: 'abc' })
    expect(parseHash(blendHref('abc'))).toEqual({ page: 'blend', username: null, blendId: 'abc' })
  })
  it('falls back on malformed blend paths', () => {
    expect(parseHash('#/blend').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/blends/').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/blends/a/b').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/blends/%E0%A4%A')).toEqual({ page: DEFAULT_PAGE, username: null })
  })
})

describe('userHref and userListHref', () => {
  it('build links that parseHash reads back', () => {
    expect(parseHash(userHref('reil_99'))).toEqual({ page: 'user', username: 'reil_99' })
    expect(parseHash(userListHref('reil_99'))).toEqual({ page: 'user-list', username: 'reil_99' })
  })
  it('puts the username before /my-list', () => {
    expect(userListHref('reil_99')).toBe('#/u/reil_99/my-list')
  })
})

describe('review discussion routes', () => {
  it('reads a review page', () => {
    expect(parseHash('#/u/reil_99/review/abc-123')).toEqual({ page: 'review', username: 'reil_99', reviewId: 'abc-123' })
  })
  it('decodes both parts', () => {
    expect(parseHash('#/u/a%5Fb/review/x%2Fy')).toEqual({ page: 'review', username: 'a_b', reviewId: 'x/y' })
  })
  it('falls back for malformed review paths', () => {
    expect(parseHash('#/u/reil_99/review').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u//review/abc').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/a/b').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/%E0%A4%A/review/abc').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/%E0%A4%A').page).toBe(DEFAULT_PAGE)
  })
  it('builds links that parse back', () => {
    const href = reviewHref('a_b c', 'id/with slash')
    expect(href).toBe('#/u/a_b%20c/review/id%2Fwith%20slash')
    expect(parseHash(href)).toEqual({ page: 'review', username: 'a_b c', reviewId: 'id/with slash' })
  })
})

describe('Community routes', () => {
  it('opens on the Reviews tab by default', () => {
    expect(parseHash('#/community')).toEqual({ page: 'community', username: null, tab: 'reviews' })
    expect(parseHash('#/community/reviews')).toEqual({ page: 'community', username: null, tab: 'reviews' })
  })
  it('reads the Leaderboard tab', () => {
    expect(parseHash('#/community/leaderboard')).toEqual({ page: 'community', username: null, tab: 'leaderboard' })
  })
  it('keeps the old #/leaderboard address working, on the Leaderboard tab', () => {
    expect(parseHash('#/leaderboard')).toEqual({ page: 'community', username: null, tab: 'leaderboard' })
  })
  it('falls back for unknown tabs and extra path parts', () => {
    expect(parseHash('#/community/nope').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/community/leaderboard/x').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/community/').page).toBe(DEFAULT_PAGE)
  })
  it('builds links that parse back', () => {
    expect(communityHref()).toBe('#/community')
    expect(communityHref('reviews')).toBe('#/community')
    expect(communityHref('leaderboard')).toBe('#/community/leaderboard')
    expect(parseHash(communityHref('leaderboard')).tab).toBe('leaderboard')
    expect(parseHash(communityHref()).tab).toBe('reviews')
  })
})

describe('comment deep links', () => {
  it('reads a link to one comment', () => {
    expect(parseHash('#/u/reil_99/review/abc/c/def')).toEqual({ page: 'review', username: 'reil_99', reviewId: 'abc', commentId: 'def' })
  })
  it('leaves commentId out of a plain review link', () => {
    expect(parseHash('#/u/reil_99/review/abc').commentId).toBeUndefined()
  })
  it('decodes all three parts', () => {
    expect(parseHash('#/u/a%5Fb/review/x%2Fy/c/p%2Fq')).toEqual({ page: 'review', username: 'a_b', reviewId: 'x/y', commentId: 'p/q' })
  })
  it('falls back for malformed comment paths', () => {
    expect(parseHash('#/u/reil_99/review/abc/c').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/abc/c/').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/abc/c/d/e').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/abc/x/def').page).toBe(DEFAULT_PAGE)
    expect(parseHash('#/u/reil_99/review/abc/c/%E0%A4%A').page).toBe(DEFAULT_PAGE)
  })
  it('builds links that parse back', () => {
    const href = reviewCommentHref('a_b c', 'id/with slash', 'c/1')
    expect(parseHash(href)).toEqual({ page: 'review', username: 'a_b c', reviewId: 'id/with slash', commentId: 'c/1' })
  })
})

describe('watched-with profile links', () => {
  it('reads a profile picked out at one movie, and userWatchedWithHref builds a link it reads back', () => {
    expect(userWatchedWithHref('reil_99', 693134)).toBe('#/u/reil_99/watched-with/693134')
    expect(parseHash(userWatchedWithHref('reil_99', 693134))).toEqual({ page: 'user', username: 'reil_99', watchedWith: 693134 })
  })

  it('a plain profile has no movie picked out', () => {
    expect(parseHash('#/u/reil_99').watchedWith).toBeUndefined()
  })

  it('falls back on malformed movie ids', () => {
    for (const hash of ['#/u/reil_99/watched-with/', '#/u/reil_99/watched-with/abc', '#/u/reil_99/watched-with/0', '#/u/reil_99/watched-with/12/x', '#/u/%E0%A4%A/watched-with/12']) {
      expect(parseHash(hash).page).toBe(DEFAULT_PAGE)
    }
  })
})
