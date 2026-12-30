import type { Lane, RankGrade, RoundMetrics } from './gameEngine'
import type { PlayMode } from './leaderboard'

export const AUTO_RESET_MS = 15_000
export const TYPING_HOLD_MS = 3000
export const INITIALS_LENGTH = 3
export const RESULTS_GUARD_MS = 700

export type ResultAction = 'SAVE' | 'WAIT' | 'RESTART'

/** Makes a rapid second submit harmless while preserving the explicit Play Again action. */
export class ResultActionGate {
  private savedAt: number | null = null

  reset(): void {
    this.savedAt = null
  }

  next(now: number, hasInitials: boolean): ResultAction {
    if (this.savedAt === null && hasInitials) {
      this.savedAt = now
      return 'SAVE'
    }
    if (this.savedAt !== null && now - this.savedAt < RESULTS_GUARD_MS) return 'WAIT'
    return 'RESTART'
  }
}

export interface ScoreEntry {
  readonly initials: string
  readonly grade: RankGrade
  readonly mode: PlayMode
  readonly metrics: RoundMetrics
  readonly bestReactionMs: number | null
}

/** The local leaderboard plugs in here. */
export type ScoreSubmitHandler = (entry: ScoreEntry) => void

export const sanitizeInitials = (value: string): string =>
  value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, INITIALS_LENGTH)

export function fasterSide(leftMs: number | null, rightMs: number | null): Lane | null {
  if (leftMs === null || rightMs === null || Math.round(leftMs) === Math.round(rightMs)) return null
  return leftMs < rightMs ? 'LEFT' : 'RIGHT'
}

/** Inactivity countdown. Activity restarts it, typing freezes it briefly. */
export class InactivityCountdown {
  private remaining = AUTO_RESET_MS
  private lastTick = 0
  private heldUntil = 0

  restart(now: number): void {
    this.remaining = AUTO_RESET_MS
    this.lastTick = now
    this.heldUntil = now
  }

  /** The hold expires on its own, so abandoned initials cannot stall the booth. */
  typing(now: number): void {
    this.tick(now)
    // A final keystroke can arrive just as the countdown reaches zero, before the next UI tick.
    if (this.remaining === 0) this.remaining = TYPING_HOLD_MS
    this.heldUntil = now + TYPING_HOLD_MS
    this.lastTick = now
  }

  isPaused(now: number): boolean {
    return now < this.heldUntil
  }

  /** Returns the milliseconds left. */
  tick(now: number): number {
    const running = now - Math.max(this.lastTick, this.heldUntil)
    if (running > 0) this.remaining = Math.max(0, this.remaining - running)
    this.lastTick = Math.max(this.lastTick, now)
    return this.remaining
  }
}
