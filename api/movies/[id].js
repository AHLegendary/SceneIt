import { getAdminClient, getUserFromRequest } from '../_lib/supabaseAdmin.js';
import { tmdbFetch, toMovie } from '../_lib/tmdb.js';
import { pickDetails } from '../../src/lib/movieDetails.js';
import { isUpcoming } from '../../src/lib/releaseDates.js';

const MOVIE_COLUMNS = 'tmdb_id, title, year, poster_path, genres, overview';
// With the release date (20261202031000_upcoming_bookmarks).
const COLUMNS_WITH_DATE = `${MOVIE_COLUMNS}, release_date`;
// An unreleased movie's stored date is checked against TMDb again after this long.
const DATE_RECHECK_MS = 24 * 60 * 60 * 1000;

// GET  /api/movies/27205   movie info from TMDb, with the details the panel
//                          shows (runtime, director, cast, tagline, backdrop)
// POST /api/movies/27205   makes sure the movie is in our `movies` table so it
//                          can be ranked (rankings.movie_id points at it).
//                          Logged-in users only. Returns the saved row.
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const id = String(req.query.id ?? '');
  if (!/^\d{1,10}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid movie id' });
  }

  if (req.method === 'POST') return saveMovie(req, res, Number(id));

  try {
    const data = await tmdbFetch(`/movie/${id}`, { append_to_response: 'credits' });
    res.setHeader?.('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ movie: { ...toMovie(data), ...pickDetails(data) } });
  } catch (error) {
    if (error.status === 404) {
      return res.status(404).json({ error: 'Movie not found' });
    }
    console.error('Movie details failed:', error.message);
    return res.status(502).json({ error: "Couldn't load movie, try again later." });
  }
}

async function saveMovie(req, res, tmdbId) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Log in to rank movies.' });
    }

    const db = getAdminClient();
    let withDate = true;
    let existing = await db.from('movies').select(`${COLUMNS_WITH_DATE}, cached_at`).eq('tmdb_id', tmdbId).maybeSingle();
    if (existing.error && isMissingColumn(existing.error)) {
      // The release_date migration isn't applied yet: work as before.
      withDate = false;
      existing = await db.from('movies').select(MOVIE_COLUMNS).eq('tmdb_id', tmdbId).maybeSingle();
    }
    if (existing.error) throw existing.error;
    if (existing.data && !(withDate && needsDateCheck(existing.data))) {
      return res.status(200).json({ movie: withoutCachedAt(existing.data) });
    }

    // Only save what TMDb confirms exists, never what the client sent.
    let raw;
    try {
      raw = await tmdbFetch(`/movie/${tmdbId}`);
    } catch (error) {
      if (error.status === 404 && !existing.data) return res.status(404).json({ error: 'Movie not found' });
      // Known movie, only its date needed checking: keep what we have.
      if (existing.data) return res.status(200).json({ movie: withoutCachedAt(existing.data) });
      throw error;
    }
    const { release_date: releaseDate, ...row } = toMovie(raw);
    const saved = await db
      .from('movies')
      .upsert({ ...row, ...(withDate ? { release_date: releaseDate } : {}), cached_at: new Date().toISOString() }, { onConflict: 'tmdb_id' })
      .select(withDate ? COLUMNS_WITH_DATE : MOVIE_COLUMNS)
      .single();
    if (saved.error) throw saved.error;
    return res.status(existing.data ? 200 : 201).json({ movie: saved.data });
  } catch (error) {
    console.error('Saving movie failed:', error.message);
    return res.status(502).json({ error: "Couldn't save that movie, try again." });
  }
}

// A stored movie gets its release date (re)checked when it has none yet (saved
// before dates were kept) and could be unreleased, or when it's still
// unreleased and the check is a day old: dates move, and an upcoming movie must not stay "upcoming" (or
// unrankable) on a stale date.
function needsDateCheck(row) {
  // No date stored: only worth asking TMDb when the movie could still be
  // unreleased (this year or later). Older movies are out by definition.
  if (!row.release_date) return Number.isInteger(row.year) && row.year >= new Date().getUTCFullYear();
  if (!isUpcoming(row)) return false;
  const checked = Date.parse(row.cached_at ?? '');
  return !Number.isFinite(checked) || Date.now() - checked > DATE_RECHECK_MS;
}

function withoutCachedAt(row) {
  const { cached_at: _cachedAt, ...rest } = row;
  return rest;
}

// PostgREST's "column does not exist" (42703) / "not in the schema cache" (PGRST204).
function isMissingColumn(error) {
  return error?.code === '42703' || error?.code === 'PGRST204' || /release_date/.test(error?.message ?? '');
}
