import { describe, expect, it } from 'vitest'
import { cleanReleaseDate, formatReleaseDate, isUpcoming, todayUtc } from '../../src/lib/releaseDates.js'

const NOW = Date.parse('2026-12-01T23:30:00Z')

describe('release dates', () => {
  it('accepts only real calendar dates', () => {
    expect(cleanReleaseDate('2026-12-19')).toBe('2026-12-19')
    for (const bad of ['', null, undefined, 'TBA', '2026-02-30', '2026-13-01', '2026-1-5', ' 2026-12-19x']) {
      expect(cleanReleaseDate(bad)).toBeNull()
    }
  })

  it('uses the UTC date as today', () => {
    expect(todayUtc(NOW)).toBe('2026-12-01')
    expect(todayUtc(Date.parse('2026-12-02T00:00:01Z'))).toBe('2026-12-02')
  })

  it('treats release day as released and only later dates as upcoming', () => {
    expect(isUpcoming('2026-12-02', NOW)).toBe(true)
    expect(isUpcoming('2026-12-01', NOW)).toBe(false)
    expect(isUpcoming('2026-11-30', NOW)).toBe(false)
    expect(isUpcoming({ release_date: '2027-01-15' }, NOW)).toBe(true)
    expect(isUpcoming({ release_date: null }, NOW)).toBe(false)
    expect(isUpcoming({}, NOW)).toBe(false)
    expect(isUpcoming('garbage', NOW)).toBe(false)
  })

  it('formats without shifting the day', () => {
    expect(formatReleaseDate('2026-12-19')).toBe('Dec 19, 2026')
    expect(formatReleaseDate('2027-01-01')).toBe('Jan 1, 2027')
    expect(formatReleaseDate('nope')).toBeNull()
  })
})
