import { describe, expect, it } from 'vitest'
import { lightingWarningFromLuma } from './lighting'

describe('lighting quality thresholds', () => {
  it('warns for dim or washed-out frames without flagging threshold boundaries', () => {
    expect(lightingWarningFromLuma(44.9)).toBe('DIM')
    expect(lightingWarningFromLuma(45)).toBeNull()
    expect(lightingWarningFromLuma(128)).toBeNull()
    expect(lightingWarningFromLuma(235)).toBeNull()
    expect(lightingWarningFromLuma(235.1)).toBe('WASHED_OUT')
  })

  it('ignores invalid luminance readings', () => {
    expect(lightingWarningFromLuma(Number.NaN)).toBeNull()
    expect(lightingWarningFromLuma(Number.POSITIVE_INFINITY)).toBeNull()
  })
})