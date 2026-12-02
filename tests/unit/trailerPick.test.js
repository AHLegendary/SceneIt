import { describe, expect, it } from 'vitest'
import { embedErrorMessage, embedUrl, isEmbeddable, languageOf, pickTrailer, watchUrl } from '../../src/lib/trailerPick.js'

const v = (extra) => ({ site: 'YouTube', key: 'abcdefghijk', type: 'Trailer', official: true, iso_639_1: 'en', name: 'Official Trailer', size: 1080, published_at: '2024-01-01T00:00:00.000Z', ...extra })

describe('pickTrailer', () => {
  it('prefers an official trailer in the viewer\'s language', () => {
    const picked = pickTrailer([
      v({ key: 'frenchTrail', iso_639_1: 'fr', name: 'Bande-annonce' }),
      v({ key: 'englishTrai' }),
    ], 'en')
    expect(picked).toEqual({ key: 'englishTrai', site: 'YouTube', name: 'Official Trailer', type: 'Trailer', official: true, language: 'en' })
    expect(pickTrailer([v({ key: 'frenchTrail', iso_639_1: 'fr' }), v({ key: 'englishTrai' })], 'fr').key).toBe('frenchTrail')
  })

  it('falls back to another official trailer, then a teaser', () => {
    expect(pickTrailer([v({ key: 'germanTrail', iso_639_1: 'de' }), v({ key: 'teaserEngli', type: 'Teaser' })], 'en').key).toBe('germanTrail')
    expect(pickTrailer([v({ key: 'teaserEngli', type: 'Teaser' }), v({ key: 'clipEnglish', type: 'Clip' })], 'en').key).toBe('teaserEngli')
    expect(pickTrailer([v({ key: 'offTeaser01', type: 'Teaser' }), v({ key: 'fanTeaser01', type: 'Teaser', official: false })], 'en').key).toBe('offTeaser01')
    // An official teaser in another language still beats nothing.
    expect(pickTrailer([v({ key: 'frTeaser001', type: 'Teaser', iso_639_1: 'fr' })], 'en').key).toBe('frTeaser001')
  })

  it('only picks official videos: never unofficial trailers or teasers, clips or featurettes', () => {
    expect(pickTrailer([v({ key: 'fanTeaser01', type: 'Teaser', official: false })], 'en')).toBeNull()
    expect(pickTrailer([
      v({ official: false }),
      v({ type: 'Teaser', official: false }),
      v({ type: 'Teaser', official: undefined }),
      v({ type: 'Clip' }),
      v({ type: 'Featurette' }),
      v({ type: 'Behind the Scenes' }),
    ], 'en')).toBeNull()
  })

  it('takes the sharpest, then the newest, within a tier', () => {
    expect(pickTrailer([v({ key: 'small480abc', size: 480 }), v({ key: 'big1080abcd', size: 1080 })]).key).toBe('big1080abcd')
    expect(pickTrailer([v({ key: 'older000000', published_at: '2020-01-01' }), v({ key: 'newer000000', published_at: '2023-01-01' })]).key).toBe('newer000000')
  })

  it('only allows YouTube with a well-formed key', () => {
    expect(pickTrailer([v({ site: 'Vimeo', key: '12345678' })])).toBeNull()
    expect(pickTrailer([v({ key: 'short' })])).toBeNull()
    expect(pickTrailer([v({ key: 'abc"><scrip' })])).toBeNull()
    expect(pickTrailer([v({ key: '../../evil1' })])).toBeNull()
    expect(pickTrailer(null)).toBeNull()
    expect(pickTrailer([null, {}])).toBeNull()
    expect(isEmbeddable(v())).toBe(true)
  })

  it('falls back to the video type when the name is blank, and trims long names', () => {
    expect(pickTrailer([v({ name: '  ' })]).name).toBe('Trailer')
    expect(pickTrailer([v({ name: 'x'.repeat(300) })]).name).toHaveLength(120)
  })
})

describe('embedding', () => {
  const trailer = { site: 'YouTube', key: 'abcdefghijk' }

  it('uses the privacy-enhanced player, muted when it autoplays', () => {
    const url = new URL(embedUrl(trailer, { origin: 'http://localhost:5182' }))
    expect(url.origin).toBe('https://www.youtube-nocookie.com')
    expect(url.pathname).toBe('/embed/abcdefghijk')
    expect(url.searchParams.get('autoplay')).toBe('1')
    expect(url.searchParams.get('mute')).toBe('1')
    expect(url.searchParams.get('origin')).toBe('http://localhost:5182')
    expect(url.searchParams.get('rel')).toBe('0')
  })

  it('leaves autoplay off when asked (reduced motion)', () => {
    const url = new URL(embedUrl(trailer, { autoplay: false }))
    expect(url.searchParams.has('autoplay')).toBe(false)
    expect(url.searchParams.has('mute')).toBe(false)
  })

  it('refuses anything not on the allowlist', () => {
    expect(embedUrl({ site: 'Vimeo', key: 'abcdefghijk' })).toBeNull()
    expect(watchUrl({ site: 'YouTube', key: 'bad key!!!!' })).toBeNull()
    expect(watchUrl(trailer)).toBe('https://www.youtube.com/watch?v=abcdefghijk')
  })

  it('explains player errors', () => {
    expect(embedErrorMessage(150)).toMatch(/doesn't allow/)
    expect(embedErrorMessage(101)).toMatch(/doesn't allow/)
    expect(embedErrorMessage(100)).toMatch(/removed or made private/)
    expect(embedErrorMessage(5)).toMatch(/this browser/)
    expect(embedErrorMessage('offline')).toMatch(/offline/)
    expect(embedErrorMessage(999)).toMatch(/couldn't play/)
  })
})

describe('languageOf', () => {
  it('reduces a locale to a two-letter code', () => {
    expect(languageOf('en-US')).toBe('en')
    expect(languageOf('FR')).toBe('fr')
    expect(languageOf('')).toBe('en')
    expect(languageOf('1x')).toBe('en')
    expect(languageOf(undefined)).toBe('en')
  })
})
