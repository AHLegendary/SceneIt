import { describe, expect, it } from 'vitest'
import { railDistance } from '../../src/features/home/useCurvedRail.js'

// Distance of a slot from the middle of the visible rail, -1..1.
describe('railDistance', () => {
  // A 1000px-wide visible rail starting 50px in (padding), slots 200px wide.
  const d = (left, scroll = 0) => railDistance(left, 200, scroll, 50, 1000)

  it('is 0 for a slot centred in the visible rail', () => {
    expect(d(450)).toBe(0)
  })

  it('is negative left of the middle and positive right of it', () => {
    expect(d(50)).toBeCloseTo(-0.8)
    expect(d(850)).toBeCloseTo(0.8)
  })

  it('follows the scroll position', () => {
    expect(d(850, 400)).toBe(0)
    expect(d(450, 400)).toBeCloseTo(-0.8)
  })

  it('clamps far-away slots to -1 and 1', () => {
    expect(d(-2000)).toBe(-1)
    expect(d(5000)).toBe(1)
  })

  it('is 0 when the rail has no width yet', () => {
    expect(railDistance(300, 200, 0, 0, 0)).toBe(0)
  })
})
