import { describe, expect, it } from 'vitest'
import { paceRace } from './pace'

describe('benchmark pace race', () => {
  it('compares live score with the linear halfway target', () => {
    expect(paceRace(1680, 3000, 22_500)).toEqual({
      targetScore: 1500,
      delta: 180,
      playerProgress: 0.56,
      recordProgress: 0.5,
    })
  })

  it('clamps elapsed time and handles missing or invalid scores safely', () => {
    expect(paceRace(100, 0, 60_000)).toEqual({ targetScore: 0, delta: 100, playerProgress: 1, recordProgress: 0 })
    expect(paceRace(Number.NaN, Number.NaN, 0)).toEqual({ targetScore: 0, delta: 0, playerProgress: 0, recordProgress: 0 })
  })
})