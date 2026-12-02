import { describe, expect, it } from 'vitest'
import { rankMovement } from '../../src/features/ranking/selectionFx.js'

describe('rankMovement', () => {
  it('is up when the rank number got smaller', () => {
    expect(rankMovement(13, 7)).toEqual({ kind: 'up', amount: 6 })
  })
  it('is down when the rank number got bigger', () => {
    expect(rankMovement(9, 10)).toEqual({ kind: 'down', amount: 1 })
  })
  it('is unchanged for the same canonical rank, including a shared tie rank', () => {
    expect(rankMovement(7, 7)).toEqual({ kind: 'same', amount: 0 })
  })
  it('marks a movie that was not ranked before as new', () => {
    expect(rankMovement(undefined, 9)).toEqual({ kind: 'new', amount: null })
  })
  it('is unavailable without an after-rank', () => {
    expect(rankMovement(3, undefined)).toEqual({ kind: 'unavailable', amount: null })
  })
})
