import type { SpawnRecord } from './gameEngine'

/** How long the start screen keeps a challenge for a friend who has not stepped up. */
export const CHALLENGE_WAIT_MS = 60_000

/** The first player's drones and score. Held in memory only, with no camera data. */
export interface Challenge {
  readonly initials: string
  readonly score: number
  readonly script: readonly SpawnRecord[]
}

export class ChallengeSlot {
  private challenge: Challenge | null = null
  private lapsesAt = 0

  offer(challenge: Challenge, now: number): void {
    this.challenge = challenge
    this.lapsesAt = now + CHALLENGE_WAIT_MS
  }

  /** Restarts the wait for a challenge that is still on offer. */
  hold(now: number): void {
    if (this.challenge) this.lapsesAt = now + CHALLENGE_WAIT_MS
  }

  current(now: number): Challenge | null {
    if (this.challenge && now >= this.lapsesAt) this.challenge = null
    return this.challenge
  }

  clear(): void {
    this.challenge = null
  }
}

export function challengeVerdict(score: number, { initials, score: target }: Challenge): string {
  if (score > target) return `YOU BEAT ${initials} (${target})`
  if (score < target) return `${initials} STILL LEADS (${target})`
  return `DEAD HEAT WITH ${initials} (${target})`
}
