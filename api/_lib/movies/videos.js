import { tmdbFetch } from '../tmdb.js';
import { languageOf, pickTrailerOptions } from '../../../src/lib/trailerPick.js';

// GET /api/movies/videos?ids=157336,27205&lang=en
//
// The trailer to show for each movie (up to 20 per request, so a whole row is
// one call): TMDb's /movie/{id}/videos, narrowed by pickTrailerOptions to an official
// YouTube trailer (viewer's language first), else a teaser. Returns
//   { results: { "157336": { key, site, name, type, official, language } | null, ... },
//     failed: [ids TMDb couldn't answer for] }
// null means "no trailer we can embed". The TMDb token never leaves the server.
//
// Answers are kept in memory for a while (shorter for "no trailer", so a newly
// added trailer shows up), and the CDN may keep them too unless a lookup failed.

export const MAX_IDS = 20;
const FOUND_MS = 24 * 60 * 60 * 1000;
const NONE_MS = 6 * 60 * 60 * 1000;
const CACHE_LIMIT = 5000;
const cache = new Map(); // `${id}:${lang}` -> { trailer, at }

export function clearVideoCache() {
  cache.clear();
}

function cached(key, now) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (now - hit.at > (hit.trailer ? FOUND_MS : NONE_MS)) {
    cache.delete(key);
    return undefined;
  }
  return hit.trailer;
}

function remember(key, trailer, now) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, { trailer, at: now });
}

async function lookup(id, lang) {
  try {
    const data = await tmdbFetch(`/movie/${id}/videos`, {
      language: lang,
      include_video_language: lang === 'en' ? 'en,null' : `${lang},en,null`,
    });
    const [primary, ...others] = pickTrailerOptions(data?.results, lang);
    const alternateKeys = others.slice(0, 3).map(({ key }) => key);
    return { trailer: alternateKeys.length ? { ...primary, alternateKeys } : primary ?? null };
  } catch (error) {
    // TMDb doesn't know the movie: nothing to play, and that's an answer.
    if (error.status === 404) return { trailer: null };
    console.error(`Videos lookup failed for ${id}:`, error.message);
    return { failed: true };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const raw = String(req.query.ids ?? req.query.id ?? '');
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.some((s) => !/^\d{1,10}$/.test(s))) {
    return res.status(400).json({ error: 'Invalid movie id' });
  }
  const ids = [...new Set(parts.map(Number))].filter((n) => n > 0);
  if (!ids.length) return res.status(400).json({ error: 'Invalid movie id' });
  if (ids.length > MAX_IDS) {
    return res.status(400).json({ error: `At most ${MAX_IDS} movies at a time` });
  }
  const lang = languageOf(req.query.lang);

  const now = Date.now();
  const results = {};
  const failed = [];
  await Promise.all(
    ids.map(async (id) => {
      const key = `${id}:${lang}`;
      const hit = cached(key, now);
      if (hit !== undefined) {
        results[id] = hit;
        return;
      }
      const answer = await lookup(id, lang);
      if (answer.failed) {
        failed.push(id);
        return;
      }
      results[id] = answer.trailer;
      remember(key, answer.trailer, now);
    }),
  );

  if (failed.length === ids.length) {
    res.setHeader?.('Cache-Control', 'no-store');
    return res.status(502).json({ error: "Couldn't load trailers, try again later." });
  }
  res.setHeader?.(
    'Cache-Control',
    failed.length ? 'no-store' : 'public, s-maxage=21600, stale-while-revalidate=86400',
  );
  return res.status(200).json({ results, failed: failed.sort((a, b) => a - b) });
}
