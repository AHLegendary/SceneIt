import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTrailer, peekTrailer, prefetchTrailers, resetTrailerCache } from '../../src/lib/trailers.js'

const T = (key) => ({ key, site: 'YouTube', name: 'Official Trailer', type: 'Trailer', official: true, language: 'en' })
const answer = (results, failed = []) => ({ ok: true, status: 200, json: async () => ({ results, failed }) })
const idsOf = (call) => new URL(call[0], 'http://x').searchParams.get('ids').split(',').map(Number)

beforeEach(() => {
  resetTrailerCache()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('getTrailer', () => {
  it('batches lookups that start together into one request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ 1: T('aaaaaaaaaaa'), 2: null, 3: T('ccccccccccc') })))
    const all = Promise.all([getTrailer(1), getTrailer(2), getTrailer(3), getTrailer(1)])
    await vi.advanceTimersByTimeAsync(50)
    expect(await all).toEqual([T('aaaaaaaaaaa'), null, T('ccccccccccc'), T('aaaaaaaaaaa')])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(idsOf(fetch.mock.calls[0])).toEqual([1, 2, 3])
  })

  it('splits big batches at the server limit', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => answer(Object.fromEntries(idsOf([url]).map((id) => [id, null])))))
    const all = Promise.all(Array.from({ length: 25 }, (_, i) => getTrailer(i + 1)))
    await vi.advanceTimersByTimeAsync(50)
    await all
    expect(fetch.mock.calls.map((c) => idsOf(c).length)).toEqual([20, 5])
  })

  it('answers from the cache afterwards, without asking again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ 1: T('aaaaaaaaaaa') })))
    const first = getTrailer(1)
    await vi.advanceTimersByTimeAsync(50)
    await first
    expect(peekTrailer(1)).toEqual(T('aaaaaaaaaaa'))
    expect(await getTrailer(1)).toEqual(T('aaaaaaaaaaa'))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('forgets "no trailer" after a while, so a new trailer can show up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ 1: null })))
    const first = getTrailer(1)
    await vi.advanceTimersByTimeAsync(50)
    await first
    expect(peekTrailer(1)).toBeNull()
    vi.advanceTimersByTime(31 * 60 * 1000)
    expect(peekTrailer(1)).toBeUndefined()
  })

  it('does not remember failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ error: 'down' }) })))
    const first = getTrailer(1)
    first.catch(() => {})
    await vi.advanceTimersByTimeAsync(50)
    await expect(first).rejects.toThrow('down')
    expect(peekTrailer(1)).toBeUndefined()
  })

  it('rejects the movies the server lists as failed, and keeps the rest', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ 2: T('bbbbbbbbbbb') }, [1])))
    const one = getTrailer(1)
    one.catch(() => {})
    const two = getTrailer(2)
    await vi.advanceTimersByTimeAsync(50)
    await expect(one).rejects.toThrow()
    expect(await two).toEqual(T('bbbbbbbbbbb'))
    expect(peekTrailer(1)).toBeUndefined()
  })

  it('drops a lookup from the batch when its only caller gives up before it is sent', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => answer(Object.fromEntries(idsOf([url]).map((id) => [id, null])))))
    const controller = new AbortController()
    const stale = getTrailer(1, { signal: controller.signal })
    const kept = getTrailer(2)
    controller.abort()
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(50)
    await kept
    expect(idsOf(fetch.mock.calls[0])).toEqual([2])
  })

  it('keeps a lookup someone else still wants', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ 1: T('aaaaaaaaaaa') })))
    const controller = new AbortController()
    const stale = getTrailer(1, { signal: controller.signal })
    stale.catch(() => {})
    const other = getTrailer(1)
    controller.abort()
    await vi.advanceTimersByTimeAsync(50)
    expect(await other).toEqual(T('aaaaaaaaaaa'))
    expect(idsOf(fetch.mock.calls[0])).toEqual([1])
  })

  it('ignores ids that are not TMDb ids', async () => {
    vi.stubGlobal('fetch', vi.fn())
    expect(await getTrailer(null)).toBeNull()
    expect(await getTrailer('tmdb-1')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('prefetchTrailers', () => {
  it('asks for a whole row in one request, skipping what is cached, and swallows failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => answer(Object.fromEntries(idsOf([url]).map((id) => [id, null])))))
    const first = getTrailer(1)
    await vi.advanceTimersByTimeAsync(50)
    await first
    prefetchTrailers([1, 2, 3, 3, 4])
    await vi.advanceTimersByTimeAsync(50)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(idsOf(fetch.mock.calls[1])).toEqual([2, 3, 4])
    expect(peekTrailer(4)).toBeNull()

    fetch.mockImplementation(async () => ({ ok: false, status: 502, json: async () => ({}) }))
    prefetchTrailers([9])
    await vi.advanceTimersByTimeAsync(50)
    expect(peekTrailer(9)).toBeUndefined()
  })
})
