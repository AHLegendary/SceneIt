import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// GET /api/blends/summary: every blend the caller is in, one request.
const db = vi.hoisted(() => ({ members: [], rankings: {}, error: null, queries: [] }));

function query(table) {
  const filters = [];
  const q = {
    select: () => q,
    order: () => q,
    eq: (col, value) => { filters.push((r) => r[col] === value); return q; },
    in: (col, values) => { filters.push((r) => values.includes(r[col])); return q; },
    then: (resolve) => {
      db.queries.push(table);
      if (db.error) return resolve({ data: null, error: db.error });
      if (table === 'blend_members') return resolve({ data: db.members.filter((r) => filters.every((f) => f(r))), error: null });
      const rows = Object.entries(db.rankings).flatMap(([user_id, list]) => list.map((r) => ({ ...r, user_id })));
      return resolve({ data: rows.filter((r) => filters.every((f) => f(r))), error: null });
    },
  };
  return q;
}

vi.mock('../../api/_lib/supabaseAdmin.js', () => ({
  getAdminClient: () => ({ from: query }),
  getUserFromRequest: async (req) => (req.headers?.authorization === 'Bearer good' ? { id: 'ana' } : null),
}));

const { default: summary } = await import('../../api/blends/summary.js');
const { default: recommendations } = await import('../../api/blends/recommendations.js');
const { clearBlendCaches } = await import('../../api/_lib/blendInsights.js');

const B1 = '00000000-0000-0000-0000-0000000000b1';
const B2 = '00000000-0000-0000-0000-0000000000b2';
const B3 = '00000000-0000-0000-0000-0000000000b3';

function mockRes() {
  const res = {};
  res.status = vi.fn((code) => { res.statusCode = code; return res; });
  res.json = vi.fn((body) => { res.body = body; return res; });
  return res;
}
const call = async (handler, { query = {}, headers = { authorization: 'Bearer good' }, method = 'GET' } = {}) => {
  const res = mockRes();
  await handler({ method, headers, query }, res);
  return res;
};
const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
const ranked = (order, category = 'loved') =>
  order.map((id, position) => ({ movie_id: id, position, category, movies: { tmdb_id: id, title: `Movie ${id}`, year: 2020, poster_path: `/p${id}.jpg`, genres: ['Drama'], overview: '' } }));

beforeEach(() => {
  clearBlendCaches();
  vi.stubEnv('TMDB_READ_TOKEN', 'test-token');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) })));
  db.error = null;
  db.queries = [];
  // B1: Ana + Ben. B2: Ana + Ben + Cat. B3: Ben + Cat (Ana isn't in it).
  db.members = [
    { blend_id: B1, user_id: 'ana' }, { blend_id: B1, user_id: 'ben' },
    { blend_id: B2, user_id: 'ana' }, { blend_id: B2, user_id: 'ben' }, { blend_id: B2, user_id: 'cat' },
    { blend_id: B3, user_id: 'ben' }, { blend_id: B3, user_id: 'cat' },
  ];
  db.rankings = {
    ana: ranked(ids.slice(0, 10)),
    ben: ranked([...ids.slice(0, 10)].reverse().concat([110])),
    cat: ranked(ids.slice(0, 10).concat([111])),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/blends/summary', () => {
  it('checks method and login', async () => {
    expect((await call(summary, { method: 'POST' })).statusCode).toBe(405);
    expect((await call(summary, { headers: {} })).statusCode).toBe(401);
  });

  it("covers only the caller's blends", async () => {
    const res = await call(summary);
    expect(res.statusCode).toBe(200);
    expect(res.body.blends.map((b) => b.id).sort()).toEqual([B1, B2]);
  });

  it('gives the same compatibility as the blend page', async () => {
    const res = await call(summary);
    for (const blend of res.body.blends) {
      const detail = await call(recommendations, { query: { id: blend.id } });
      expect(blend.compatibility).toEqual(detail.body.compatibility);
    }
    const b1 = res.body.blends.find((b) => b.id === B1);
    expect(b1.compatibility).toMatchObject({ percent: 30, mode: 'standard', pairCount: 1 });
    const b2 = res.body.blends.find((b) => b.id === B2);
    expect(b2.compatibility.pairCount).toBe(3);
  });

  it('previews the first three picks in page order and counts the rest', async () => {
    const res = await call(summary);
    const b2 = res.body.blends.find((b) => b.id === B2);
    const detail = await call(recommendations, { query: { id: B2 } });
    const order = [...detail.body.results].sort((a, b) => {
      const band = (r) => (r.lovedCount >= 2 ? 0 : r.lovedCount === 1 ? 1 : 2);
      return band(a) - band(b);
    });
    expect(b2.preview.map((m) => m.tmdb_id)).toEqual(order.slice(0, 3).map((r) => r.movie.tmdb_id));
    expect(b2.total).toBe(detail.body.results.length);
    expect(Object.keys(b2).sort()).toEqual(['compatibility', 'id', 'preview', 'total']);
  });

  it('reads each member once even when they share blends', async () => {
    await call(summary);
    expect(db.queries.filter((t) => t === 'rankings')).toHaveLength(3);
  });

  it('answers an empty list for someone in no blends', async () => {
    db.members = db.members.filter((m) => m.user_id !== 'ana');
    expect((await call(summary)).body).toEqual({ blends: [] });
  });

  it('notices a new ranking straight away (cache keyed by the rankings)', async () => {
    const before = (await call(summary)).body.blends.find((b) => b.id === B1).compatibility.percent;
    db.rankings.ben = ranked(ids.slice(0, 10));
    const after = (await call(summary)).body.blends.find((b) => b.id === B1).compatibility.percent;
    expect(before).toBe(30);
    expect(after).toBe(100);
  });

  it('notices a member leaving', async () => {
    const before = (await call(summary)).body.blends.find((b) => b.id === B2).compatibility.pairCount;
    db.members = db.members.filter((m) => !(m.blend_id === B2 && m.user_id === 'cat'));
    const after = (await call(summary)).body.blends.find((b) => b.id === B2).compatibility.pairCount;
    expect([before, after]).toEqual([3, 1]);
  });

  it('fails cleanly when the database does', async () => {
    db.error = { message: 'boom' };
    expect((await call(summary)).statusCode).toBe(500);
  });
});
