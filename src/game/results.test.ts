import { describe, expect, it } from 'vitest'
import { AUTO_RESET_MS, fasterSide, InactivityCountdown, sanitizeInitials, TYPING_HOLD_MS } from './results'

describe('sanitizeInitials', () => {
  it('keeps at most three uppercase letters and digits', () => {
    expect(sanitizeInitials('a-d 7x')).toBe('AD7')
    expect(sanitizeInitials('é!_')).toBe('')
  })
})

describe('fasterSide', () => {
  it('picks the quicker peek and needs both sides', () => {
    expect(fasterSide(400, 500)).toBe('LEFT')
    expect(fasterSide(600, 500)).toBe('RIGHT')
    expect(fasterSide(500, 500)).toBeNull()
    expect(fasterSide(null, 500)).toBeNull()
  })
})

describe('InactivityCountdown', () => {
  const started = () => {
    const countdown = new InactivityCountdown()
    countdown.restart(1000)
    return countdown
  }

  it('runs out after 15 seconds of inactivity', () => {
    const countdown = started()

    expect(AUTO_RESET_MS).toBe(15_000)
    expect(countdown.tick(6000)).toBe(10_000)
    expect(countdown.tick(16_000)).toBe(0)
  })

  it('pauses while initials are typed and resumes afterwards', () => {
    const countdown = started()
    countdown.typing(6000)

    expect(countdown.tick(6000 + TYPING_HOLD_MS)).toBe(10_000)
    expect(countdown.tick(7000 + TYPING_HOLD_MS)).toBe(9000)
  })

  it('restarts on other activity', () => {
    const countdown = started()
    countdown.tick(12_000)
    countdown.restart(12_000)

    expect(countdown.tick(13_000)).toBe(14_000)
  })
})
