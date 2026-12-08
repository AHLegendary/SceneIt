// Frontend data layer for our movie API (api/movies/*). UI components call
// these instead of fetch().

async function getJson(url, options) {
  const response = await (options ? fetch(url, options) : fetch(url));
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Something went wrong, try again later.');
    // Lets the UI tell "temporarily unavailable" (503) from other failures.
    error.status = response.status;
    throw error;
  }
  return body;
}

function requireList(value) {
  if (!Array.isArray(value)) throw new Error('Search returned an unexpected response.');
  return value;
}

export async function searchMovies(query) {
  const { results } = await getJson(`/api/movies/search?q=${encodeURIComponent(query)}`);
  return requireList(results);
}

// This week's most popular movies on TMDb (through our API), in the
// `movies` table shape plus backdrop_path.
export async function fetchTrending() {
  const { results } = await getJson('/api/movies/trending');
  return results;
}

export async function getMovie(tmdbId) {
  const { movie } = await getJson(`/api/movies/${encodeURIComponent(tmdbId)}`);
  return movie;
}

// IMDb and Rotten Tomatoes scores for a movie outside the built-in catalog (the
// catalog has them baked in). The server looks them up on OMDb and caches them.
// Returns { ratings: { imdb, imdb_votes, rt, checked } | null, imdb_id }. A movie
// with no scores gives ratings: null, and that answer is remembered for the session;
// a failed request throws and isn't, so the next try asks again.
const ratingsCache = new Map();

export async function getRatings(tmdbId) {
  if (ratingsCache.has(tmdbId)) return ratingsCache.get(tmdbId);
  const body = await getJson(`/api/movies/ratings?id=${encodeURIComponent(tmdbId)}`);
  const result = { ratings: body.ratings ?? null, imdb_id: body.imdb_id ?? null };
  ratingsCache.set(tmdbId, result);
  return result;
}

// Where a movie can be watched in the US (streaming, rent, buy), from TMDb.
// Returns { link, stream, rent, buy }; see api/movies/providers.js. Cached for the
// session, like the ratings above; a failed request throws and isn't remembered.
const providersCache = new Map();

export async function getProviders(tmdbId) {
  if (providersCache.has(tmdbId)) return providersCache.get(tmdbId);
  const body = await getJson(`/api/movies/providers?id=${encodeURIComponent(tmdbId)}`);
  const result = { link: body.link ?? null, stream: body.stream ?? [], rent: body.rent ?? [], buy: body.buy ?? [] };
  providersCache.set(tmdbId, result);
  return result;
}

export class UnauthorizedError extends Error {}

// TMDb's recommendations for each seed movie (TMDb ids). Ids are sorted so
// the same set of seeds always hits the same cached URL.
// Returns [{ seed, movies: [{ tmdb_id, title, ..., tmdb_rating, tmdb_votes }] }].
export async function getRecommendations(tmdbIds) {
  const ids = [...new Set(tmdbIds)].sort((a, b) => a - b);
  if (!ids.length) return [];
  const { results } = await getJson(`/api/movies/recommendations?ids=${ids.join(',')}`);
  return results;
}

// Makes sure a movie is in the database so it can be ranked. The server
// checks the access token, looks the movie up on TMDb and saves it.
// Returns the saved row ({ tmdb_id, title, year, ... }). Throws
// UnauthorizedError when the server rejects the token, so the caller can
// refresh the session and try again.
export async function saveMovie(tmdbId, accessToken) {
  const response = await fetch(`/api/movies/${encodeURIComponent(tmdbId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) throw new UnauthorizedError(body.error || 'Log in to rank movies.');
  if (!response.ok) throw new Error(body.error || 'Something went wrong, try again later.');
  return body.movie;
}

// Actors whose name matches the query: [{ id, name, profile_path }].
export async function searchPeople(query) {
  const { people } = await getJson(`/api/movies/actors?q=${encodeURIComponent(query)}`);
  return requireList(people);
}

// An actor's movies, most popular first, in the `movies` table shape.
export async function getPersonMovies(personId) {
  const { results } = await getJson(`/api/movies/actors?id=${encodeURIComponent(personId)}`);
  return requireList(results);
}
