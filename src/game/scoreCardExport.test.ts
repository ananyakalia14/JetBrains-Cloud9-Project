import { describe, expect, it } from 'vitest'
import { scoreCardModel } from './scoreCardExport'

describe('esports score card model', () => {
  it('formats all metrics and sanitizes initials for the local PNG', () => {
    expect(scoreCardModel({
      initials: 'a!bcd',
      grade: 'A',
      archetype: 'DUAL-LANE SURGEON',
      score: 2450,
      avgReactionLeftMs: 412.6,
      avgReactionRightMs: null,
      accuracyPercent: 82.4,
      exposurePercent: 31.7,
      jiggleBonuses: 2,
      coachInsight: 'Practice the right return.',
    })).toMatchObject({
      displayInitials: 'ABC',
      reactionLeft: '413 ms',
      reactionRight: '—',
      accuracy: '82%',
      exposure: '32%',
      score: 2450,
      jiggleBonuses: 2,
    })
  })
})