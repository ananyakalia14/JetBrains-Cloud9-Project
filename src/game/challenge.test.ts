import { describe, expect, it } from 'vitest'
import { CHALLENGE_WAIT_MS, ChallengeSlot, challengeVerdict, type Challenge } from './challenge'

const challenge: Challenge = { initials: 'ACE', score: 1200, script: [] }

describe('friend challenge', () => {
  it('waits for the friend, then lapses so strangers get a normal round', () => {
    const slot = new ChallengeSlot()
    slot.offer(challenge, 1000)

    expect(slot.current(1000 + CHALLENGE_WAIT_MS - 1)).toBe(challenge)
    expect(slot.current(1000 + CHALLENGE_WAIT_MS)).toBeNull()
    expect(slot.current(1000)).toBeNull()
  })

  it('restarts the wait after a failed calibration, and can be cancelled', () => {
    const slot = new ChallengeSlot()
    slot.offer(challenge, 0)
    slot.hold(50_000)
    expect(slot.current(50_000 + CHALLENGE_WAIT_MS - 1)).toBe(challenge)

    slot.clear()
    slot.hold(60_000)
    expect(slot.current(60_000)).toBeNull()
  })

  it('announces who came out ahead', () => {
    expect(challengeVerdict(1500, challenge)).toBe('YOU BEAT ACE (1200)')
    expect(challengeVerdict(900, challenge)).toBe('ACE STILL LEADS (1200)')
    expect(challengeVerdict(1200, challenge)).toBe('DEAD HEAT WITH ACE (1200)')
  })
})
