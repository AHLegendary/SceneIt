import { getAdminClient, getUserFromRequest } from '../_lib/supabaseAdmin.js';
import { blendInsights, displayOrder, loadRankings } from '../_lib/blendInsights.js';

// How many poster previews a blend card shows.
const PREVIEW = 3;

// GET /api/blends/summary
// Authorization: Bearer <access token>
//
// What the Movie Blend overview's cards need for every blend the caller is
// in, in one request (no request per card):
//   { blends: [{ id, compatibility, preview: [movie], total }] }
//   * compatibility: same object and same computation as
//     /api/blends/recommendations, so the overview and the blend page agree
//   * preview: the first three recommended movies in the order the blend page
//     shows them; total: how many recommendations there are in all
// Each member's rankings are read once even when they share several blends.
// Only the caller's own blends are looked at.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const user = await getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Log in to see your blends.' });
  }

  const db = getAdminClient();
  const mine = await db.from('blend_members').select('blend_id').eq('user_id', user.id);
  if (mine.error) {
    console.error('Blend summary failed:', mine.error.message);
    return res.status(500).json({ error: "Couldn't load your blends, try again later." });
  }
  const blendIds = [...new Set((mine.data ?? []).map((m) => m.blend_id))];
  if (!blendIds.length) return res.status(200).json({ blends: [] });

  const all = await db
    .from('blend_members')
    .select('blend_id, user_id')
    .in('blend_id', blendIds)
    .order('joined_at', { ascending: true });
  if (all.error) {
    console.error('Blend summary failed:', all.error.message);
    return res.status(500).json({ error: "Couldn't load your blends, try again later." });
  }
  const membersOf = new Map(blendIds.map((id) => [id, []]));
  for (const row of all.data ?? []) membersOf.get(row.blend_id)?.push(row.user_id);

  const loaded = await loadRankings(db, [...membersOf.values()].flat());
  if (loaded.error) {
    console.error('Blend summary rankings failed:', loaded.error.message);
    return res.status(500).json({ error: "Couldn't load your blends, try again later." });
  }

  const blends = await Promise.all(
    blendIds.map(async (id) => {
      const { results, compatibility } = await blendInsights(id, membersOf.get(id), loaded.lists);
      return {
        id,
        compatibility,
        preview: displayOrder(results).slice(0, PREVIEW).map((r) => r.movie),
        total: results.length,
      };
    }),
  );
  return res.status(200).json({ blends });
}
