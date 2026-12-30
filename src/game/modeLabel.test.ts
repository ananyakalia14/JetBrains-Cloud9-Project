import { describe, expect, it } from 'vitest'
import { modeLabel } from './leaderboard'

describe('score mode labels', () => {
  it('names both ways of playing', () => {
    expect(modeLabel('webcam')).toBe('WEBCAM')
    expect(modeLabel('keyboard')).toBe('KEYBOARD')
  })
})
