// Server-only: a blend's recommendations and compatibility, worked out from
// every member's rankings. Shared by /api/blends/recommendations (one blend's
// page) and /api/blends/summary (the overview's cards), so both always show
// the same compatibility and the same recommendation order.
//
// Reads rankings with the admin client. Callers must check that the asking
// user is a member first. Only group-level facts come out: who loved a
// recommended movie (blend members are shown that already) and the
// compatibility number with evidence counts. Never a member's list.
//
// Caching, per server instance:
//   * TMDb's recommendations per seed movie, for TMDB_TTL. They don't depend on
//     anyone's rankings. Failures aren't cached.
//   * the finished insights per blend, keyed by the member ids and the exact
//     ranking rows (movie, position, category). A new ranking, a rerank or a
//     member joining or leaving changes the key, so a stale result can't be
//     served; the old entry just ages out.

import { tmdbFetch, toMovie } from './tmdb.js';
import { mergeTmdbRecs } from '../../src/features/recommendations/recommend.js';
import { addCatalogLinks, BLEND_REC_LIMIT, pickBlendSeeds, scoreBlend } from '../../src/features/blends/blendRecs.js';
import { compatibilityReport, publicCompatibility, rowsToEntries } from '../../src/features/blends/compatibility.js';
import { getCatalog } from '../../src/lib/localStore.js';

const TMDB_TTL = 30 * 60 * 1000;
const INSIGHTS_TTL = 10 * 60 * 1000;
const MAX_ENTRIES = 500;

const tmdbCache = new Map(); // seed tmdb id -> { at, movies }
const insightsCache = new Map(); // key -> { at, value }

// Tests reset between cases.
export function clearBlendCaches() {
  tmdbCache.clear();
  insightsCache.clear();
}

function remember(cache, key, value) {
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, value);
}

// TMDb's recommendations for one movie, like fetchTmdbRecommendations in
// tmdb.js but keeping backdrop_path, which a blend uses as its cover.
async function seedRecommendations(tmdbId) {
  const hit = tmdbCache.get(tmdbId);
  if (hit && Date.now() - hit.at < TMDB_TTL) return hit.movies;
  const data = await tmdbFetch(`/movie/${tmdbId}/recommendations`, { page: '1' });
  const movies = (data.results ?? [])
    .filter((m) => m && m.id && m.title && !m.adult)
    .map((m) => ({
      ...toMovie(m),
      backdrop_path: m.backdrop_path || null,
      tmdb_rating: m.vote_average ?? null,
      tmdb_votes: m.vote_count ?? null,
    }));
  remember(tmdbCache, tmdbId, { at: Date.now(), movies });
  return movies;
}

const RANKING_COLUMNS = 'movie_id, position, category, movies(tmdb_id, title, year, poster_path, genres, overview)';

// userId -> ranking rows, best first. One query per member: a single query
// would hit the API's 1000-row cap. Returns { lists } or { error }.
export async function loadRankings(db, userIds) {
  const unique = [...new Set(userIds)];
  const results = await Promise.all(
    unique.map((id) =>
      db
        .from('rankings')
        .select(RANKING_COLUMNS)
        .eq('user_id', id)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed) return { error: failed.error };
  return { lists: new Map(unique.map((id, i) => [id, results[i].data ?? []])) };
}

// One member's rankings as tiers of movies, best first. Movie ids are TMDb ids
// here, matching the candidates from TMDb.
function toTiers(rows) {
  const byPosition = new Map();
  for (const row of rows) {
    if (!row.movies) continue;
    const movie = { ...row.movies, id: row.movie_id, tmdb_id: row.movie_id, category: row.category };
    if (!byPosition.has(row.position)) byPosition.set(row.position, []);
    byPosition.get(row.position).push(movie);
  }
  return [...byPosition.entries()].sort(([a], [b]) => a - b).map(([, tier]) => tier);
}

function fingerprint(blendId, memberIds, lists) {
  const parts = [blendId];
  for (const id of memberIds) {
    parts.push(id);
    for (const r of lists.get(id) ?? []) parts.push(`${r.movie_id}:${r.position}:${r.category}`);
  }
  return parts.join('|');
}

// The order the blend page shows recommendations in: loved by several, loved
// by one (the "Recommended for your group" row), then discoveries. Inside each
// group scoreBlend's order is kept.
export function displayOrder(results) {
  const band = (r) => (r.lovedCount >= 2 ? 0 : r.lovedCount === 1 ? 1 : 2);
  return results.map((r, i) => [r, i]).sort(([a, i], [b, j]) => band(a) - band(b) || i - j).map(([r]) => r);
}

// { results, compatibility } for one blend. memberIds in blend order;
// lists from loadRankings. results are the API's recommendation rows.
export async function blendInsights(blendId, memberIds, lists) {
  const key = fingerprint(blendId, memberIds, lists);
  const hit = insightsCache.get(key);
  if (hit && Date.now() - hit.at < INSIGHTS_TTL) return hit.value;

  const rows = memberIds.map((id) => lists.get(id) ?? []);
  const compatibility = publicCompatibility(compatibilityReport(rows.map(rowsToEntries)), memberIds.length);
  if (memberIds.length < 2) return { results: [], compatibility };

  const memberTiers = rows.map(toTiers);

  // TMDb finds movies nobody in the blend has ranked. Without it the blend
  // still works from the members' own lists.
  const seeds = pickBlendSeeds(memberTiers);
  const settled = await Promise.allSettled(seeds.map((m) => seedRecommendations(m.tmdb_id)));
  const tmdbResults = [];
  let tmdbFailed = false;
  settled.forEach((outcome, i) => {
    if (outcome.status === 'fulfilled') tmdbResults.push({ seed: seeds[i].tmdb_id, movies: outcome.value });
    else {
      tmdbFailed = true;
      console.warn('TMDb recommendations failed for a blend seed:', outcome.reason?.message);
    }
  });
  const seedsByTmdb = new Map(seeds.map((m) => [m.tmdb_id, m]));
  const merged = mergeTmdbRecs(tmdbResults, seedsByTmdb, (row) => ({ ...row, id: row.tmdb_id }));
  const links = merged.links;
  const candidates = [...merged.candidates, ...addCatalogLinks(seeds, getCatalog(), links)];

  const results = scoreBlend(memberTiers, candidates, { links })
    .slice(0, BLEND_REC_LIMIT)
    .map(({ movie, lovedCount, lovedBy, memberCount, because }) => ({
      movie: {
        tmdb_id: movie.tmdb_id,
        title: movie.title,
        year: movie.year ?? null,
        poster_path: movie.poster_path ?? null,
        backdrop_path: movie.backdrop_path ?? null,
        genres: movie.genres ?? [],
        overview: movie.overview ?? '',
      },
      lovedCount,
      lovedBy: lovedBy.map((i) => memberIds[i]),
      memberCount,
      because: because?.title ?? null,
    }));

  const value = { results, compatibility };
  // A partial TMDb answer would stick for the whole TTL; try again next time.
  if (!tmdbFailed) remember(insightsCache, key, { at: Date.now(), value });
  return value;
}
