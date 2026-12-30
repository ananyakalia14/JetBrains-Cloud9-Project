/** Pure timing and camera math behind the range visuals and the pulse. No DOM. */
export const VIEW_WIDTH = 960
export const VIEW_HEIGHT = 540
export const MAX_ROLL_DEGREES = 1.8
const FOV_STRETCH = 0.025
const FOV_SHIFT = 10
export const HIT_STOP_MS = 30
/** A hostile locks its laser and flashes during this final stretch before firing. */
export const FINAL_WARNING_MS = 250
/** Time out of cover before the barrier starts to glow amber. */
export const EXPOSED_WARNING_MS = 1800
const EXPOSED_ESCALATION_MS = 2200
/** Both lanes are dimmed this much from behind cover. */
export const COVER_LANE_DIM = 0.5
/** The lane behind the cover during a full lean. */
export const MASKED_LANE_DIM = 0.8
/** A full lean moves the cover far enough to hide the opposite lane. */
const COVER_SLIDE = 335
const COVER_HALF_WIDTH = 135
const COVER_WIDEN = 14
/** Lean spring: settles in about a quarter of a second with a slight overshoot. */
const SPRING_FREQUENCY = 22
const SPRING_DAMPING = 0.75
export const POPUP_MS = 900
export const POPUP_RISE = 45
const POPUP_ROW = 28
const POPUP_WIDTH = 180
/** The pulse adds a hi-hat inside this window. */
export const PULSE_HAT_MS = 15_000
export const PULSE_CLUTCH_MS = 5000

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Spring {
  readonly position: number
  readonly velocity: number
}

export interface Alert {
  readonly label: string
  readonly color: string
  /** A lower priority never replaces a higher one that is still showing. */
  readonly priority: number
  readonly until: number
}

export interface CameraPose {
  /** Radians, positive is clockwise on screen. */
  readonly roll: number
  readonly scaleX: number
  readonly shiftX: number
}

export interface PulseBeat {
  readonly intervalMs: number
  readonly level: number
  readonly hat: boolean
  /** 0 until the clutch window, then rising to 1 at the buzzer. */
  readonly tension: number
}

const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value))

/** `offset` runs from -1 (peeking left) to 1 (peeking right). */
export function cameraPose(offset: number): CameraPose {
  const amount = clamp(offset, -1, 1)
  return {
    roll: -amount * MAX_ROLL_DEGREES * (Math.PI / 180),
    scaleX: 1 + Math.abs(amount) * FOV_STRETCH,
    shiftX: amount * FOV_SHIFT,
  }
}

/** Exact solution of a damped spring, so the motion is the same at any frame rate. */
export function stepSpring({ position, velocity }: Spring, target: number, elapsedMs: number): Spring {
  const seconds = Math.max(0, elapsedMs) / 1000
  const decay = SPRING_DAMPING * SPRING_FREQUENCY
  const swing = SPRING_FREQUENCY * Math.sqrt(1 - SPRING_DAMPING ** 2)
  const offset = position - target
  const pull = (velocity + decay * offset) / swing
  const envelope = Math.exp(-decay * seconds)
  const cos = Math.cos(swing * seconds)
  const sin = Math.sin(swing * seconds)
  const next = envelope * (offset * cos + pull * sin)
  return { position: target + next, velocity: envelope * swing * (pull * cos - offset * sin) - decay * next }
}

/** The cover is widest at centre and slides away from the lane being peeked. */
export function coverPlacement(offset: number): { readonly x: number; readonly halfWidth: number } {
  // Leaves room for the spring's overshoot.
  const amount = clamp(offset, -1.1, 1.1)
  return {
    x: VIEW_WIDTH / 2 - amount * COVER_SLIDE,
    halfWidth: COVER_HALF_WIDTH + Math.max(0, 1 - Math.abs(amount)) * COVER_WIDEN,
  }
}

/** How dark a lane is, 0..1. It clears as the player leans into it and deepens as they lean away. */
export function laneDim(lane: 'LEFT' | 'RIGHT', offset: number): number {
  const toward = clamp(lane === 'LEFT' ? -offset : offset, -1, 1)
  return toward >= 0 ? COVER_LANE_DIM * (1 - toward) : COVER_LANE_DIM - toward * (MASKED_LANE_DIM - COVER_LANE_DIM)
}

/** Matches the canvas transform: rotate and stretch about the view centre. */
export function worldToScreen({ x, y }: Point, { roll, scaleX, shiftX }: CameraPose): Point {
  const dx = (x - VIEW_WIDTH / 2 - shiftX) * scaleX
  const dy = y - VIEW_HEIGHT / 2
  return {
    x: VIEW_WIDTH / 2 + dx * Math.cos(roll) - dy * Math.sin(roll),
    y: VIEW_HEIGHT / 2 + dx * Math.sin(roll) + dy * Math.cos(roll),
  }
}

/** `null` while the exposure is still acceptable, otherwise 0 (amber) to 1 (crimson). */
export function exposureHeat(exposedMs: number): number | null {
  if (exposedMs <= EXPOSED_WARNING_MS) return null
  return clamp((exposedMs - EXPOSED_WARNING_MS) / EXPOSED_ESCALATION_MS)
}

/** Moves a new callout up in rows until it is clear of the ones still on screen. */
export function placePopup(live: readonly (Point & { readonly createdAt: number })[], x: number, y: number, now: number): number {
  const taken = live
    .filter((popup) => now - popup.createdAt < POPUP_MS && Math.abs(popup.x - x) < POPUP_WIDTH)
    .map((popup) => popup.y - (Math.max(0, now - popup.createdAt) / POPUP_MS) * POPUP_RISE)
  let row = y
  while (taken.some((other) => Math.abs(other - row) < POPUP_ROW)) row -= POPUP_ROW / 2
  return row
}

/** The one place big status messages appear, so two can never overlap. */
export class AlertSlot {
  private alert: Alert | null = null

  push(alert: Alert, now: number): void {
    const showing = this.current(now)
    if (!showing || alert.priority >= showing.priority) this.alert = alert
  }

  current(now: number): Alert | null {
    if (this.alert && this.alert.until <= now) this.alert = null
    return this.alert
  }

  clear(): void {
    this.alert = null
  }
}

export function pulseBeat(timeRemainingMs: number): PulseBeat {
  const late = clamp((PULSE_HAT_MS - timeRemainingMs) / (PULSE_HAT_MS - PULSE_CLUTCH_MS))
  const tension = clamp((PULSE_CLUTCH_MS - timeRemainingMs) / PULSE_CLUTCH_MS)
  return {
    intervalMs: 1000 - 200 * late - 300 * tension,
    level: 0.14 + 0.06 * late + 0.14 * tension,
    hat: timeRemainingMs <= PULSE_HAT_MS,
    tension,
  }
}

/**
 * Freezes the picture only. The engine keeps reading the real clock, so the round timer
 * and drone charges are unaffected.
 */
export class HitStop {
  private pending = false
  private until = -Infinity

  trigger(): void {
    this.pending = true
  }

  /** `true` when the frame at `now` should be left as it is on screen. */
  holds(now: number): boolean {
    if (this.pending) {
      // The impact frame itself is drawn, and the freeze is measured from it.
      this.pending = false
      this.until = now + HIT_STOP_MS
      return false
    }
    return now < this.until
  }

  reset(): void {
    this.pending = false
    this.until = -Infinity
  }
}
