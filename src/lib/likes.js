// Hearts on reviews and comments (see 20261201000000_community_likes_search).
// Each call sets your like on or off and returns what the database now says:
// { liked, count }. Liking twice is harmless (the database keeps one like per
// person), and the count is the real total, not a local guess.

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
