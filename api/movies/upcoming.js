import { getAdminClient } from '../_lib/supabaseAdmin.js';
import { tmdbFetch, toMovie } from '../_lib/tmdb.js';
import { isUpcoming, todayUtc } from '../../src/lib/releaseDates.js';

// GET /api/movies/upcoming   movies that haven't come out yet, from TMDb
//
// TMDb's /movie/upcoming list also carries movies released in the last few
// weeks, so the list is filtered here, at request time: only movies whose
// primary release date is after today (UTC) are returned. Movies without a
// usable date, adult titles and duplicates (TMDb pages can overlap) are
// dropped. Same shape as trending (our `movies` table plus backdrop_path),
// in TMDb's order (most popular first).
//
// Response: { results: [...], today: 'YYYY-MM-DD' }.
//
// Release dates move. When TMDb reports a different date for a movie we
// already keep in `movies`, the stored date is updated (service role, best
// effort; the answer never waits on or fails because of it). Popular Upcoming
// reads those stored dates.
const PAGES = ['1', '2'];
const MAX_RESULTS = 20;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let results;
  try {
    const pages = await Promise.all(PAGES.map((page) => tmdbFetch('/movie/upcoming', { page })));
    const now = Date.now();
    const seen = new Set();
    results = [];
    for (const raw of pages.flatMap((data) => data.results ?? [])) {
      if (!raw || !Number.isInteger(raw.id) || !raw.title || raw.adult || seen.has(raw.id)) continue;
      const movie = { ...toMovie(raw), backdrop_path: raw.backdrop_path || null };
      if (!isUpcoming(movie, now)) continue;
      seen.add(raw.id);
      results.push(movie);
      if (results.length === MAX_RESULTS) break;
    }
  } catch (error) {
    console.error('Upcoming failed:', error.message);
    return res.status(502).json({ error: "Couldn't load upcoming movies, try again later." });
  }

  await refreshStoredDates(results);
  // Short cache: a movie leaves the list the day it comes out (the browser
  // filters again too).
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
  return res.status(200).json({ results, today: todayUtc() });
}

// Updates movies.release_date for listed movies we already keep whose date
// TMDb has changed. Never inserts movies and never throws.
async function refreshStoredDates(movies) {
  if (!movies.length) return;
  try {
    const db = getAdminClient();
    const ids = movies.map((m) => m.tmdb_id);
    const { data, error } = await db.from('movies').select('tmdb_id, release_date').in('tmdb_id', ids);
    if (error) throw error;
    const dateOf = new Map(movies.map((m) => [m.tmdb_id, m.release_date]));
    for (const row of data ?? []) {
      const fresh = dateOf.get(row.tmdb_id);
      if (fresh && row.release_date !== fresh) {
        const update = await db.from('movies').update({ release_date: fresh }).eq('tmdb_id', row.tmdb_id);
        if (update.error) throw update.error;
      }
    }
  } catch (error) {
    console.warn('Refreshing stored release dates failed:', error.message);
  }
}
