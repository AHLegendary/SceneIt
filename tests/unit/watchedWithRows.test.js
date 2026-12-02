import { describe, expect, it, vi } from 'vitest'

// The Supabase client needs env vars; these helpers never call it.
vi.mock('../../src/lib/supabase.js', () => ({ supabase: {} }))

const { rowsToWatchedWith } = await import('../../src/lib/mentions.js')

const row = (movieId, title, friendId, friendUsername, taggedAt) => ({
  movie_id: movieId,
  title,
  year: 2024,
  poster_path: null,
  genres: [],
  overview: '',
  release_date: null,
  friend_id: friendId,
  friend_username: friendUsername,
  tagged_at: taggedAt,
})

describe('rowsToWatchedWith', () => {
  it('groups friends under one movie and keeps the newest-first order', () => {
    const items = rowsToWatchedWith([
      row(900001, 'Later Movie', 'u1', 'nina', '2026-12-02T00:00:02Z'),
      row(900002, 'Earlier Movie', 'u1', 'nina', '2026-12-02T00:00:01Z'),
      row(900002, 'Earlier Movie', 'u2', 'arni', '2026-12-02T00:00:01Z'),
    ])
    expect(items.map((i) => [i.movie.title, i.friends.map((f) => f.username)])).toEqual([
      ['Later Movie', ['nina']],
      ['Earlier Movie', ['nina', 'arni']],
    ])
    expect(items[0].movie.tmdb_id).toBe(900001)
  })

  it('handles an empty answer and skips rows without a usable movie', () => {
    expect(rowsToWatchedWith(null)).toEqual([])
    expect(rowsToWatchedWith([row(0, '', 'u1', 'nina', 'x')])).toEqual([])
  })
})
