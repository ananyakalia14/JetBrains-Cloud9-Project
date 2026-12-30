import { describe, expect, it } from 'vitest'
import { coachInsight, type CoachStats } from './coachInsight'

const base: CoachStats = {
  avgReactionLeftMs: null,
  avgReactionRightMs: null,
  exposurePercent: 20,
  accuracyPercent: 90,
  hits: 4,
  misses: 0,
  decoysTriggered: 0,
  hitsTaken: 0,
  bestStreak: 2,
  jiggleBonuses: 0,
}

describe('coach insight', () => {
  it('uses the left/right gap and gives a side-specific action', () => {
    expect(coachInsight({ ...base, avgReactionLeftMs: 420, avgReactionRightMs: 504 })).toEqual({
      title: 'DUAL-LANE SURGEON',
      sentence: 'Your LEFT peek was 84ms faster — practice the right return to cover.',
    })
  })

  it('selects the jiggle archetype and reports the measured bonus count', () => {
    expect(coachInsight({ ...base, jiggleBonuses: 3 })).toMatchObject({
      title: 'JIGGLE DEMON',
      sentence: 'You earned 3 jiggle returns — keep snapping to cover within 900ms.',
    })
  })

  it('coaches decoy discipline using actual decoy and accuracy stats', () => {
    expect(coachInsight({ ...base, decoysTriggered: 2, accuracyPercent: 63 })).toMatchObject({
      title: 'TRIGGER HAPPY',
      sentence: 'You tagged 2 decoys at 63% accuracy — confirm the red silhouette before firing.',
    })
  })

  it('invites a player who never fired to lean out instead of blaming their aim', () => {
    expect(coachInsight({ ...base, hits: 0, misses: 0, accuracyPercent: 0, bestStreak: 0 })).toEqual({
      title: 'WARMING UP',
      sentence: 'No shots fired yet — lean out from cover and click the red drones.',
    })
  })

  it('recommends cover after a safe low-exposure round', () => {
    expect(coachInsight(base)).toMatchObject({ title: 'ICE-COLD ANCHOR' })
  })

  it('recognizes a clean long streak as clutch play', () => {
    expect(coachInsight({ ...base, bestStreak: 6 })).toMatchObject({
      title: 'CLUTCH SPECIALIST',
      sentence: 'Your 6-tag streak survived with 0 hits taken — keep that covered reset between peeks.',
    })
  })

  it('calls out exposure and damage when cover discipline needs work', () => {
    expect(coachInsight({ ...base, exposurePercent: 62, hitsTaken: 2 })).toMatchObject({
      title: 'COVER DISCIPLINE',
      sentence: 'You spent 62% exposed and took 2 hits — return to CENTER after each tag.',
    })
  })
})