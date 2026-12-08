// Hearts on reviews and comments (see 20261201000000_community_likes_search).
// Each call sets your like on or off and returns what the database now says:
// { liked, count }. Liking twice is harmless (the database keeps one like per
// person), and the count is the real total, not a local guess.

import { fetchReviewFeed } from './reviewFeed.js'
import { supabase } from './supabase.js'

export const LIKE_ERROR = "Couldn't save your like. Check your connection and try again."
export const LIKE_LOGIN = 'Log in to like reviews and comments.'

async function setLike(fn, idArg, id, liked) {
  const { data, error } = await supabase.rpc(fn, { [idArg]: id, p_liked: Boolean(liked) })
  if (error) {
    console.error(`${fn} failed`, error)
    throw new Error(error.message === 'not_authenticated' ? LIKE_LOGIN : LIKE_ERROR)
  }
  const row = Array.isArray(data) ? data[0] : data
  return { liked: Boolean(row?.liked), count: Number(row?.like_count ?? 0) }
}

export const setReviewLike = (reviewId, liked) => setLike('set_review_like', 'p_review_id', reviewId, liked)
export const setCommentLike = (commentId, liked) => setLike('set_comment_like', 'p_comment_id', commentId, liked)

export async function fetchReviewLikeSummary(reviewId, viewerId, movieTitle) {
  const { data, error } = await supabase.rpc('get_review_like_summary', { p_review_id: reviewId })
  if (error) {
    // Older databases still support reading your own like and saving a like.
    if (error.code !== 'PGRST202' && error.code !== '42883') throw error
    if (movieTitle) {
      // Use an exact review match from Community while the summary RPC rolls out.
      const item = await fetchReviewFeed({ query: movieTitle, limit: 50 })
        .then(({ items }) => items.find(({ review }) => review.id === reviewId), () => null)
      if (item) return item.likes
    }
    if (!viewerId) return { mine: false, count: null }
    const own = await supabase.from('review_likes').select('review_id')
      .eq('review_id', reviewId).eq('user_id', viewerId).maybeSingle()
    if (own.error) throw own.error
    return { mine: Boolean(own.data), count: null }
  }
  const row = data?.[0]
  return row ? { mine: Boolean(row.liked), count: Number(row.like_count) } : null
}
