/** "Lean to Start" detection for the attract screen, before any calibration exists. */
export const LEAN_START_HOLD_MS = 800
/** Offset from the resting head position that counts as a lean, as a fraction of frame width. */
export const LEAN_START_OFFSET = 0.08
const SETTLE_MS = 500
/** Head movement tolerated while settling or holding. Someone walking past exceeds it. */
const STILL_TOLERANCE = 0.1
const LOST_FACE_MS = 500
const REST_DRIFT = 0.05

export type LeanDirection = 'LEFT' | 'RIGHT'

export interface LeanToStartStatus {
  readonly direction: LeanDirection | null
  /** 0..1, where 1 means the lean was held long enough. */
  readonly progress: number
}

const IDLE: LeanToStartStatus = { direction: null, progress: 0 }

export class LeanToStart {
  private rest: number | null = null
  private anchor = 0
  private since: number | null = null
  private direction: LeanDirection | null = null
  private lastSeenAt = 0

  reset(): void {
    this.rest = null
    this.since = null
    this.direction = null
  }

  /** `position` is mirrored like the tracker output: smaller values are further left. */
  update(position: number | null, timestamp: number): LeanToStartStatus {
    if (position === null) {
      if (timestamp - this.lastSeenAt > LOST_FACE_MS) this.reset()
      return IDLE
    }
    this.lastSeenAt = timestamp

    if (this.rest === null) {
      // Learn the resting position only once the head has stayed put.
      if (this.since === null || Math.abs(position - this.anchor) > STILL_TOLERANCE) this.hold(position, timestamp)
      else if (timestamp - this.since >= SETTLE_MS) {
        this.rest = position
        this.since = null
      }
      return IDLE
    }

    const offset = position - this.rest
    if (Math.abs(offset) < LEAN_START_OFFSET) {
      if (Math.abs(offset) < LEAN_START_OFFSET / 2) this.rest += offset * REST_DRIFT
      this.since = null
      this.direction = null
      return IDLE
    }

    const direction = offset < 0 ? 'LEFT' : 'RIGHT'
    if (this.since === null || direction !== this.direction || Math.abs(position - this.anchor) > STILL_TOLERANCE) {
      this.direction = direction
      this.hold(position, timestamp)
    }
    return { direction, progress: Math.min(1, (timestamp - this.since!) / LEAN_START_HOLD_MS) }
  }

  private hold(position: number, timestamp: number): void {
    this.anchor = position
    this.since = timestamp
  }
}
