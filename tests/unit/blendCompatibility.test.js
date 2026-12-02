import { describe, expect, it } from 'vitest'
import {
  compatibilityReport,
  cosine,
  genreProfile,
  normalize,
  pairScore,
  publicCompatibility,
  rowsToEntries,
} from '../../src/features/blends/compatibility.js'

// n movies, best first. reverse: worst first. All in one genre.
const list = (prefix = 'm', reverse = false, genre = 'animation', n = 10) =>
  Array.from({ length: n }, (_, i) => ({ id: prefix + i, rank: reverse ? n - i : i + 1, genres: [genre] }))

// The approved kit's 12 cases (resources/sceneit-movie-blend-complete/qa/compatibility.test.mjs),
// unchanged, so this port stays behaviour-identical to the reference.
describe('kit reference cases', () => {
  it('identical hybrid', () => expect(compatibilityReport([list(), list()]).percent).toBe(100))
  it('reversed rank identical genres', () => expect(compatibilityReport([list(), list('m', true)]).percent).toBe(30))
  it('genre only', () => {
    const p = pairScore(list(), list('b'))
    expect(p.score).toBe(1)
    expect(p.mode).toBe('genre-only')
  })
  it('different genres', () => expect(pairScore(list(), list('b', false, 'horror')).score).toBe(0))
  it('insufficient data', () => expect(compatibilityReport([list(), []]).percent).toBeNull())
  it('four people six pairs', () => expect(compatibilityReport(Array.from({ length: 4 }, () => list())).pairs).toHaveLength(6))
  it('five people ten pairs', () => expect(compatibilityReport(Array.from({ length: 5 }, () => list())).pairs).toHaveLength(10))
  it('ties symmetric', () => {
    const a = list().map((e) => ({ ...e, rank: 1 }))
    expect(pairScore(a, a).rank).toBe(1)
  })
  it('duplicate conflicting ranks rejected', () => expect(() => pairScore([...list(), { id: 'm0', rank: 99 }], list())).toThrow())
  it('limited overlap reduces rank weight', () => expect(pairScore(list('m', false, 'animation', 5), list()).weight).toBe(0.35))
  it('missing genre data rank only', () => expect(pairScore(list().map((e) => ({ ...e, genres: [] })), list()).mode).toBe('rank-only'))
  it('all pairs need evidence', () => expect(compatibilityReport([list(), list(), []]).percent).toBeNull())
})

describe('rank agreement', () => {
  it('counts one-sided ties as half and shared ties as agreement', () => {
    const a = [1, 2, 3, 4, 5].map((n) => ({ id: n, rank: n }))
    const tiedTop = [{ id: 1, rank: 1 }, { id: 2, rank: 1 }, { id: 3, rank: 3 }, { id: 4, rank: 4 }, { id: 5, rank: 5 }]
    // 10 movie pairs; only (1,2) differs: tied for one member -> 0.5.
    expect(pairScore(a, tiedTop).rank).toBeCloseTo(9.5 / 10)
    expect(pairScore(tiedTop, tiedTop).rank).toBe(1)
  })

  it('needs 5 shared movies before rank counts; no overlap and no genres means no score', () => {
    const p = pairScore(list('a', false, 'x', 4).map((e) => ({ ...e, genres: [] })), list('a', false, 'x', 4).map((e) => ({ ...e, genres: [] })))
    expect(p).toMatchObject({ score: null, rank: null, mode: 'unavailable', shared: 4 })
    expect(pairScore(list('a'), list('b')).shared).toBe(0)
  })

  it('reversed rankings with no genres are 0, not missing', () => {
    const noGenre = (l) => l.map((e) => ({ ...e, genres: [] }))
    expect(pairScore(noGenre(list()), noGenre(list('m', true))).score).toBe(0)
  })

  it('ignores exact duplicates and entries without an id or rank', () => {
    expect(normalize([{ id: 1, rank: 1 }, { id: 1, rank: 1 }, { id: null, rank: 2 }, { id: 3, rank: NaN }])).toEqual([{ id: '1', rank: 1 }])
  })

  it('is symmetric', () => {
    const a = list().map((e, i) => ({ ...e, rank: [3, 1, 2, 2, 5, 9, 7, 8, 6, 4][i] }))
    expect(pairScore(a, list()).score).toBeCloseTo(pairScore(list(), a).score)
  })
})

describe('genre profile', () => {
  it('splits a movie across its distinct genres and skips movies without any', () => {
    const { out, known } = genreProfile([
      { id: 1, rank: 1, genres: ['A', 'B', 'B'] },
      { id: 2, rank: 2, genres: [] },
    ])
    expect(known).toBe(1)
    expect(out.get('A')).toBeCloseTo(0.5)
    expect(out.get('B')).toBeCloseTo(0.5)
  })

  it('gives tied movies the average of their positions', () => {
    const { out } = genreProfile([
      { id: 1, rank: 1, genres: ['A'] },
      { id: 2, rank: 1, genres: ['B'] },
    ])
    expect(out.get('A')).toBeCloseTo(out.get('B'))
  })

  it('cosine is null for an empty profile', () => expect(cosine(new Map(), new Map([['A', 1]]))).toBeNull())
})

describe('group', () => {
  it('is the plain mean over every pair for 2 to 5 members', () => {
    for (const n of [2, 3, 4, 5]) {
      const r = compatibilityReport(Array.from({ length: n }, () => list()))
      expect(r.pairs).toHaveLength((n * (n - 1)) / 2)
      expect(r.percent).toBe(100)
      expect(r.mode).toBe('standard')
    }
  })

  it('marks reduced evidence preliminary', () => {
    const r = compatibilityReport([list('m', false, 'a', 6), list('m', false, 'a', 6)])
    expect(r.mode).toBe('preliminary')
    expect(r.percent).toBe(100)
  })

  it('is unavailable for one member or more than five', () => {
    expect(compatibilityReport([list()]).percent).toBeNull()
    expect(compatibilityReport(Array.from({ length: 6 }, () => list())).mode).toBe('unavailable')
  })
})

describe('what leaves the server', () => {
  it('has only the group number and evidence counts, no per-pair scores or movies', () => {
    const report = compatibilityReport([list(), list('m', true), list('m', false, 'animation', 6)])
    const out = publicCompatibility(report, 3)
    expect(Object.keys(out).sort()).toEqual(['coverage', 'memberCount', 'mode', 'pairCount', 'percent'])
    expect(Object.keys(out.coverage).sort()).toEqual(['full', 'genreOnly', 'missing', 'reduced'])
    expect(out.pairCount).toBe(3)
    expect(out.coverage.full + out.coverage.reduced + out.coverage.genreOnly + out.coverage.missing).toBe(3)
    expect(JSON.stringify(out)).not.toMatch(/m\d/)
  })

  it('maps ranking rows (position 0 = best, genres from the movie) to entries', () => {
    expect(rowsToEntries([{ movie_id: 7, position: 0, movies: { genres: ['Drama'] } }, { movie_id: 8, position: 1, movies: null }])).toEqual([
      { id: 7, rank: 0, genres: ['Drama'] },
      { id: 8, rank: 1, genres: [] },
    ])
  })
})
