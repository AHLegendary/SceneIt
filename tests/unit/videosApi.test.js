import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler, { clearVideoCache, MAX_IDS } from '../../api/_lib/movies/videos.js'

function mockRes() {
  const res = { headers: {} }
  res.status = vi.fn((code) => { res.statusCode = code; return res })
  res.json = vi.fn((body) => { res.body = body; return res })
  res.setHeader = vi.fn((k, v) => { res.headers[k] = v })
  return res
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fail = (status) => ({ ok: false, status, json: async () => ({}) })
const trailer = (key, extra = {}) => ({ site: 'YouTube', key, type: 'Trailer', official: true, iso_639_1: 'en', name: 'Official Trailer', ...extra })
const call = async (query, method = 'GET') => { const res = mockRes(); await handler({ method, query }, res); return res }

beforeEach(() => {
  clearVideoCache()
  vi.stubEnv('TMDB_READ_TOKEN', 'secret-token')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/movies/videos', () => {
  it('returns the picked trailer for each movie, null when there is none, in one request', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/movie/1/videos')) return ok({ results: [trailer('aaaaaaaaaaa', { type: 'Clip' }), trailer('bbbbbbbbbbb')] })
      return ok({ results: [trailer('ccccccccccc', { type: 'Featurette' })] })
    }))
    const res = await call({ ids: '1,2' })
    expect(res.statusCode).toBe(200)
    expect(res.body.results['1']).toMatchObject({ key: 'bbbbbbbbbbb', site: 'YouTube', type: 'Trailer', official: true })
    expect(res.body.results['2']).toBeNull()
    expect(res.body.failed).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(res.headers['Cache-Control']).toMatch(/s-maxage/)
  })

  it('returns up to three distinct official alternatives for hover playback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ results: [
      trailer('aaaaaaaaaaa', { size: 2160 }),
      trailer('bbbbbbbbbbb', { size: 1080 }),
      trailer('bbbbbbbbbbb', { size: 720 }),
      trailer('ccccccccccc', { size: 720 }),
      trailer('ddddddddddd', { type: 'Teaser' }),
      trailer('eeeeeeeeeee', { size: 2160, official: false }),
      trailer('fffffffffff', { type: 'Teaser', size: 0 }),
    ] })))
    const res = await call({ id: '1' })
    expect(res.body.results['1']).toMatchObject({
      key: 'aaaaaaaaaaa',
      alternateKeys: ['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'],
    })
  })

  it('asks TMDb server-side with the token and the viewer\'s language, and never returns the token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ results: [] })))
    const res = await call({ ids: '7', lang: 'fr' })
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain('/movie/7/videos')
    expect(new URL(url).searchParams.get('language')).toBe('fr')
    expect(new URL(url).searchParams.get('include_video_language')).toBe('fr,en,null')
    expect(init.headers.Authorization).toBe('Bearer secret-token')
    expect(JSON.stringify(res.body)).not.toContain('secret-token')
  })

  it('ignores a bad language and uses English', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ results: [] })))
    await call({ ids: '7', lang: '<script>' })
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('language')).toBe('en')
  })

  it('accepts ?id= for one movie and removes duplicate ids', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ results: [trailer('bbbbbbbbbbb')] })))
    expect((await call({ id: '5' })).body.results['5'].key).toBe('bbbbbbbbbbb')
    clearVideoCache()
    fetch.mockClear()
    await call({ ids: '5,5,5' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([[''], ['abc'], ['1,abc'], ['1;2'], ['-1'], ['0'], ['12345678901']])('rejects ids %j', async (ids) => {
    vi.stubGlobal('fetch', vi.fn())
    const res = await call({ ids })
    expect(res.statusCode).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it(`allows at most ${MAX_IDS} movies at a time`, async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ results: [] })))
    const ids = Array.from({ length: MAX_IDS + 1 }, (_, i) => i + 1).join(',')
    expect((await call({ ids })).statusCode).toBe(400)
  })

  it('only allows GET', async () => {
    expect((await call({ ids: '1' }, 'POST')).statusCode).toBe(405)
  })

  it('treats a movie TMDb doesn\'t know as having no trailer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(404)))
    const res = await call({ ids: '9' })
    expect(res.statusCode).toBe(200)
    expect(res.body.results['9']).toBeNull()
  })

  it('lists movies it couldn\'t look up, answers the rest, and isn\'t cached by the CDN', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('/movie/1/') ? fail(500) : ok({ results: [trailer('bbbbbbbbbbb')] }))))
    const res = await call({ ids: '1,2' })
    expect(res.statusCode).toBe(200)
    expect(res.body.failed).toEqual([1])
    expect('1' in res.body.results).toBe(false)
    expect(res.body.results['2'].key).toBe('bbbbbbbbbbb')
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('fails with 502 when every lookup fails (TMDb down or no token)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(503)))
    expect((await call({ ids: '1,2' })).statusCode).toBe(502)
    vi.unstubAllEnvs()
    vi.stubEnv('TMDB_READ_TOKEN', '')
    clearVideoCache()
    expect((await call({ ids: '3' })).statusCode).toBe(502)
  })

  it('remembers answers, found and not found, so TMDb is asked once', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => ok({ results: String(url).includes('/movie/1/') ? [trailer('bbbbbbbbbbb')] : [] })))
    await call({ ids: '1,2' })
    const again = await call({ ids: '1,2' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(again.body.results['1'].key).toBe('bbbbbbbbbbb')
    expect(again.body.results['2']).toBeNull()
  })

  it('asks again after a while for movies that had no trailer (shorter than for found ones)', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn(async (url) => ok({ results: String(url).includes('/movie/1/') ? [trailer('bbbbbbbbbbb')] : [] })))
      await call({ ids: '1,2' })
      vi.advanceTimersByTime(7 * 60 * 60 * 1000)
      await call({ ids: '1,2' })
      expect(fetch.mock.calls.map(([u]) => new URL(u).pathname)).toEqual(['/3/movie/1/videos', '/3/movie/2/videos', '/3/movie/2/videos'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not remember failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(500)))
    await call({ ids: '1' })
    fetch.mockImplementation(async () => ok({ results: [trailer('bbbbbbbbbbb')] }))
    expect((await call({ ids: '1' })).body.results['1'].key).toBe('bbbbbbbbbbb')
  })
})
