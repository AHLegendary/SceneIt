import actors from '../_lib/movies/actors.js';
import detail from '../_lib/movies/detail.js';
import providers from '../_lib/movies/providers.js';
import ratings from '../_lib/movies/ratings.js';
import recommendations from '../_lib/movies/recommendations.js';
import search from '../_lib/movies/search.js';
import trending from '../_lib/movies/trending.js';
import upcoming from '../_lib/movies/upcoming.js';
import videos from '../_lib/movies/videos.js';

// Every /api/movies/* endpoint, served by ONE Vercel function.
//
// Vercel's Hobby plan allows at most 12 functions per deployment, and every
// file in api/ (outside folders starting with _) counts as one. So the movie
// endpoints live in api/_lib/movies/ (not counted) and this file sends each
// request to the right one. The URLs are unchanged:
//
//   /api/movies/search, /trending, /upcoming, /actors, /providers,
//   /ratings, /recommendations    -> the handler of the same name
//   /api/movies/27205             -> detail.js (GET details, POST save),
//                                    with req.query.id = '27205'
//
// Adding a movie endpoint: put the handler in api/_lib/movies/ and add it to
// ROUTES below. Don't add a new file under api/movies/.
export const ROUTES = {
  actors,
  providers,
  ratings,
  recommendations,
  search,
  trending,
  upcoming,
  videos,
};

// The path after /api/movies/, as segments. Read from the URL when there is
// one (Vercel, the vite dev server); otherwise from the catch-all param, which
// may be an array or a slash-joined string depending on the runtime.
export function movieSegments(req) {
  const url = typeof req.url === 'string' ? req.url : '';
  const pathname = url ? new URL(url, 'http://localhost').pathname : '';
  if (pathname.startsWith('/api/movies/')) {
    return pathname.slice('/api/movies/'.length).split('/').filter(Boolean).map(decodeURIComponent);
  }
  const param = req.query?.path;
  const parts = Array.isArray(param) ? param : typeof param === 'string' ? param.split('/') : [];
  return parts.filter(Boolean);
}

export default async function handler(req, res) {
  const segments = movieSegments(req);
  // Drop the catch-all param so handlers see only the real query string.
  const { path: _path, ...query } = req.query ?? {};
  req.query = query;

  if (segments.length !== 1) {
    return res.status(404).json({ error: 'Not found' });
  }
  const [name] = segments;
  if (Object.hasOwn(ROUTES, name)) {
    return ROUTES[name](req, res);
  }
  // Anything else is a movie id; detail.js answers 400 if it isn't one.
  req.query = { ...query, id: name };
  return detail(req, res);
}
