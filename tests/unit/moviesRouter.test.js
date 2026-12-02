import { afterEach, describe, expect, it, vi } from 'vitest';

// The real handlers are replaced: this file only checks the routing.
const calls = [];
const fake = (name) => ({ default: (req, res) => { calls.push({ name, query: req.query }); return res.status(200).json({ name }); } });
vi.mock('../../api/_lib/movies/actors.js', () => fake('actors'));
vi.mock('../../api/_lib/movies/detail.js', () => fake('detail'));
vi.mock('../../api/_lib/movies/providers.js', () => fake('providers'));
vi.mock('../../api/_lib/movies/ratings.js', () => fake('ratings'));
vi.mock('../../api/_lib/movies/recommendations.js', () => fake('recommendations'));
vi.mock('../../api/_lib/movies/search.js', () => fake('search'));
vi.mock('../../api/_lib/movies/trending.js', () => fake('trending'));
vi.mock('../../api/_lib/movies/upcoming.js', () => fake('upcoming'));
vi.mock('../../api/_lib/movies/videos.js', () => fake('videos'));

const { default: router, ROUTES, movieSegments } = await import('../../api/movies/[...path].js');

function makeRes() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

afterEach(() => { calls.length = 0; });

describe('/api/movies/[...path] router', () => {
  it.each(Object.keys(ROUTES))('sends /api/movies/%s to its handler, keeping the query', async (name) => {
    const res = makeRes();
    await router({ method: 'GET', url: `/api/movies/${name}?q=x`, query: { q: 'x', path: [name] } }, res);
    expect(res.body).toEqual({ name });
    expect(calls[0].query).toEqual({ q: 'x' });
  });

  it('sends a movie id to detail.js as req.query.id', async () => {
    const res = makeRes();
    await router({ method: 'POST', url: '/api/movies/27205', query: { path: ['27205'] } }, res);
    expect(calls[0]).toEqual({ name: 'detail', query: { id: '27205' } });
  });

  it('works without req.url (catch-all param only), as an array or a string', async () => {
    await router({ method: 'GET', query: { path: ['trending'] } }, makeRes());
    await router({ method: 'GET', query: { path: 'search', q: 'dune' } }, makeRes());
    expect(calls.map((c) => c.name)).toEqual(['trending', 'search']);
    expect(calls[1].query).toEqual({ q: 'dune' });
  });

  it('prefers the URL over a stray ?path= query param', () => {
    expect(movieSegments({ url: '/api/movies/search?path=upcoming', query: { path: 'upcoming' } })).toEqual(['search']);
  });

  it('404s on deeper paths instead of guessing', async () => {
    const res = makeRes();
    await router({ method: 'GET', url: '/api/movies/search/extra', query: {} }, res);
    expect(res.statusCode).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('does not route inherited object keys', async () => {
    const res = makeRes();
    await router({ method: 'GET', url: '/api/movies/constructor', query: {} }, res);
    expect(calls[0].name).toBe('detail');
  });
});
