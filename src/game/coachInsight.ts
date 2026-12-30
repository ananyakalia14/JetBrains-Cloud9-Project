import type { RoundMetrics } from './gameEngine'

export interface CoachStats {
  readonly avgReactionLeftMs: number | null
  readonly avgReactionRightMs: number | null
  readonly exposurePercent: number
  readonly accuracyPercent: number
  readonly hits: number
  readonly misses: number
  readonly decoysTriggered: number
  readonly hitsTaken: number
  readonly bestStreak: number
  readonly jiggleBonuses: number
}

export interface CoachInsight {
  readonly title: string
  readonly sentence: string
}

const rounded = (value: number): number => Math.round(value)

/** Chooses one reproducible archetype and coaching line from a finished round. */
export function coachInsight(stats: CoachStats | RoundMetrics): CoachInsight {
  const left = stats.avgReactionLeftMs
  const right = stats.avgReactionRightMs

  if (stats.hits + stats.misses + stats.decoysTriggered === 0) {
    return { title: 'WARMING UP', sentence: 'No shots fired yet — lean out from cover and click the red drones.' }
  }

  if (stats.jiggleBonuses >= 2) {
    return {
      title: 'JIGGLE DEMON',
      sentence: `You earned ${stats.jiggleBonuses} jiggle returns — keep snapping to cover within 900ms.`,
    }
  }

  if (stats.decoysTriggered > 0 || stats.accuracyPercent < 55) {
    return {
      title: 'TRIGGER HAPPY',
      sentence: stats.decoysTriggered > 0
        ? `You tagged ${stats.decoysTriggered} decoy${stats.decoysTriggered === 1 ? '' : 's'} at ${rounded(stats.accuracyPercent)}% accuracy — confirm the red silhouette before firing.`
        : `Accuracy was ${rounded(stats.accuracyPercent)}% — settle your crosshair before the next shot.`,
    }
  }

  if (stats.bestStreak >= 5 && stats.hitsTaken === 0) {
    return {
      title: 'CLUTCH SPECIALIST',
      sentence: `Your ${stats.bestStreak}-tag streak survived with 0 hits taken — keep that covered reset between peeks.`,
    }
  }

  if (left !== null && right !== null) {
    const gap = Math.abs(rounded(left) - rounded(right))
    if (gap <= 80) {
      return {
        title: 'DUAL-LANE SURGEON',
        sentence: `Your LEFT and RIGHT peeks were within ${gap}ms (${rounded(left)}ms vs ${rounded(right)}ms) — keep alternating lanes.`,
      }
    }
    const faster = left < right ? 'LEFT' : 'RIGHT'
    const slower = left < right ? 'RIGHT' : 'LEFT'
    return {
      title: 'DUAL-LANE SURGEON',
      sentence: `Your ${faster} peek was ${gap}ms faster — practice the ${slower.toLowerCase()} return to cover.`,
    }
  }

  if (stats.exposurePercent <= 35 && stats.hitsTaken === 0) {
    return {
      title: 'ICE-COLD ANCHOR',
      sentence: `You stayed exposed for ${rounded(stats.exposurePercent)}% and took 0 hits — keep using cover between shots.`,
    }
  }

  return {
    title: 'COVER DISCIPLINE',
    sentence: `You spent ${rounded(stats.exposurePercent)}% exposed and took ${stats.hitsTaken} hits — return to CENTER after each tag.`,
  }
}