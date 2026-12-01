import { getAdminClient, getUserFromRequest } from '../_lib/supabaseAdmin.js';
import { blendInsights, loadRankings } from '../_lib/blendInsights.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/blends/recommendations?id=<blend id>
// Authorization: Bearer <access token>
//
// Recommendations and compatibility for a blend the caller is in (see
// api/_lib/blendInsights.js, src/features/blends/blendRecs.js and
// src/features/blends/compatibility.js):
//   { results: [{ movie: { tmdb_id, title, ... }, lovedCount, lovedBy, memberCount, because }],
//     compatibility: { percent, mode, memberCount, pairCount, coverage } }
// `lovedBy` is the ids of the members who put it in "Loved it"; `because` is a
// group favorite's title or null. Reads every member's rankings with the admin
// client, but only the caller (a member) gets the answer, and nothing beyond
// who loved a movie and the group's compatibility goes out. Members don't
// have to be friends, and their profiles can be private.
// 404 { error: 'blend_not_found' } when the blend is gone or the caller isn't in it.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const user = await getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Log in to see blend recommendations.' });
  }
  const blendId = typeof req.query?.id === 'string' ? req.query.id : '';
  if (!UUID.test(blendId)) {
    return res.status(400).json({ error: 'Invalid blend id' });
  }

  const db = getAdminClient();
  const members = await db
    .from('blend_members')
    .select('user_id')
    .eq('blend_id', blendId)
    .order('joined_at', { ascending: true });
  if (members.error) {
    console.error('Blend members failed:', members.error.message);
    return res.status(500).json({ error: "Couldn't load recommendations, try again later." });
  }
  const memberIds = (members.data ?? []).map((m) => m.user_id);
  if (!memberIds.includes(user.id)) {
    return res.status(404).json({ error: 'blend_not_found' });
  }

  const loaded = await loadRankings(db, memberIds);
  if (loaded.error) {
    console.error('Blend rankings failed:', loaded.error.message);
    return res.status(500).json({ error: "Couldn't load recommendations, try again later." });
  }
  const { results, compatibility } = await blendInsights(blendId, memberIds, loaded.lists);
  return res.status(200).json({ results, compatibility });
}
