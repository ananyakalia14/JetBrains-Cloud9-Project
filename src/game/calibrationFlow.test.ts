import { describe, expect, it } from 'vitest'
import { calibrationOutcome } from './calibrationFlow'

describe('calibration outcome', () => {
  it('starts the round once all three poses are usable, even on the retry', () => {
    expect(calibrationOutcome(true, false, false)).toBe('START')
    expect(calibrationOutcome(true, false, true)).toBe('START')
  })

  it('asks for a bigger lean exactly once, then offers the keyboard', () => {
    expect(calibrationOutcome(false, true, false)).toBe('RETRY')
    expect(calibrationOutcome(false, true, true)).toBe('OFFER_KEYBOARD')
  })

  it('reports an untracked face without asking the player to lean further', () => {
    expect(calibrationOutcome(false, false, false)).toBe('NO_FACE')
  })
})
