import type { LeanState } from '../vision/leanMath'

export type GameState = 'IDLE' | 'CALIBRATING' | 'PLAYING' | 'RESULTS'
export type Lane = 'LEFT' | 'RIGHT'
export type TargetKind = 'HOSTILE' | 'DECOY'

export interface Target {
  readonly id: number
  readonly kind: TargetKind
  readonly lane: Lane
  readonly slot: number
  readonly spawnedAt: number
  /** Hostiles fire at this time, decoys despawn. */
  readonly expiresAt: number
  /** Cosmetic placement inside the lane, -1..1. */
  readonly offsetX: number
  readonly offsetY: number
}

export interface RoundMetrics {
  readonly score: number
  readonly hits: number
  readonly misses: number
  readonly decoysTriggered: number
  readonly hitsTaken: number
  readonly bestStreak: number
  readonly avgReactionLeftMs: number | null
  readonly avgReactionRightMs: number | null
  readonly exposurePercent: number
  readonly accuracyPercent: number
}

export type GameEvent =
  | { readonly type: 'SPAWN'; readonly target: Target }
  | { readonly type: 'TAG'; readonly target: Target; readonly points: number; readonly streak: number }
  | { readonly type: 'DECOY_TAG'; readonly target: Target; readonly points: number }
  | { readonly type: 'DECOY_BONUS'; readonly target: Target; readonly points: number }
  | { readonly type: 'DAMAGE'; readonly target: Target; readonly points: number }
  | { readonly type: 'COVERED'; readonly target: Target }
  | { readonly type: 'MISS' }
  | { readonly type: 'BLOCKED' }
  | { readonly type: 'ROUND_END'; readonly metrics: RoundMetrics }

export interface GameEngineOptions {
  readonly rng?: () => number
  readonly autoSpawn?: boolean
}

export const ROUND_DURATION_MS = 45_000
export const CHARGE_START_MS = 1400
export const CHARGE_END_MS = 900
export const DECOY_LIFETIME_MS = 1600
export const SLOTS_PER_LANE = 2
export const TAG_POINTS = 100
export const STREAK_BONUS_POINTS = 10
export const MAX_STREAK_BONUS_STEPS = 10
export const DECOY_PENALTY = 150
export const DECOY_BONUS = 50
export const DAMAGE_PENALTY = 200

const FIRST_SPAWN_DELAY_MS = 800
const SPAWN_INTERVAL_START_MS = 1600
const SPAWN_INTERVAL_END_MS = 750
const DECOY_CHANCE = 0.25

const lerp = (from: number, to: number, amount: number): number => from + (to - from) * amount

const average = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * Pure round simulation. Every method that takes `now` first resolves everything scheduled
 * up to that moment, so the outcome does not depend on the frame rate.
 */
export class GameEngine {
  private readonly rng: () => number
  private readonly autoSpawn: boolean
  private currentState: GameState = 'IDLE'
  private currentStance: LeanState = 'CENTER'
  private activeTargets: Target[] = []
  private nextId = 1
  private startedAt = 0
  private clock = 0
  private nextSpawnAt = 0
  private exposedMs = 0
  private score = 0
  private hits = 0
  private misses = 0
  private decoysTriggered = 0
  private hitsTaken = 0
  private streak = 0
  private bestStreak = 0
  private reactions: Record<Lane, number[]> = { LEFT: [], RIGHT: [] }

  constructor({ rng = Math.random, autoSpawn = true }: GameEngineOptions = {}) {
    this.rng = rng
    this.autoSpawn = autoSpawn
  }

  get state(): GameState {
    return this.currentState
  }

  get stance(): LeanState {
    return this.currentStance
  }

  get targets(): readonly Target[] {
    return this.activeTargets
  }

  get currentStreak(): number {
    return this.streak
  }

  get timeRemainingMs(): number {
    if (this.currentState === 'RESULTS') return 0
    if (this.currentState !== 'PLAYING') return ROUND_DURATION_MS
    return Math.max(0, this.startedAt + ROUND_DURATION_MS - this.clock)
  }

  beginCalibration(): void {
    this.resetRound()
    this.currentState = 'CALIBRATING'
  }

  reset(): void {
    this.resetRound()
    this.currentState = 'IDLE'
  }

  startRound(now: number): void {
    this.resetRound()
    this.currentState = 'PLAYING'
    this.startedAt = now
    this.clock = now
    this.nextSpawnAt = now + FIRST_SPAWN_DELAY_MS
  }

  setStance(stance: LeanState, now: number): GameEvent[] {
    const events = this.update(now)
    this.currentStance = stance
    return events
  }

  update(now: number): GameEvent[] {
    const events: GameEvent[] = []
    if (this.currentState !== 'PLAYING') return events

    const endsAt = this.startedAt + ROUND_DURATION_MS
    const until = Math.min(now, endsAt)

    for (;;) {
      const expiring = this.activeTargets.reduce<Target | null>(
        (first, target) => (first === null || target.expiresAt < first.expiresAt ? target : first),
        null,
      )
      const expiresAt = expiring?.expiresAt ?? Infinity
      const spawnAt = this.autoSpawn ? this.nextSpawnAt : Infinity

      if (expiring && expiresAt <= until && expiresAt <= spawnAt) {
        this.advanceClock(expiresAt)
        events.push(this.expire(expiring))
      } else if (spawnAt <= until && spawnAt < endsAt) {
        this.advanceClock(spawnAt)
        const spawned = this.spawnRandom(spawnAt)
        if (spawned) events.push({ type: 'SPAWN', target: spawned })
      } else {
        break
      }
    }

    this.advanceClock(until)

    if (now >= endsAt) {
      this.currentState = 'RESULTS'
      this.activeTargets = []
      events.push({ type: 'ROUND_END', metrics: this.getMetrics() })
    }

    return events
  }

  /** Fire at a target id, or at empty space with `null`. */
  shoot(targetId: number | null, now: number): GameEvent[] {
    const events = this.update(now)
    if (this.currentState !== 'PLAYING') return events

    if (this.currentStance === 'CENTER') {
      events.push({ type: 'BLOCKED' })
      return events
    }

    const target = this.activeTargets.find(({ id }) => id === targetId)
    if (!target) {
      this.misses += 1
      events.push({ type: 'MISS' })
      return events
    }

    if (target.lane !== this.currentStance) {
      events.push({ type: 'BLOCKED' })
      return events
    }

    this.remove(target)

    if (target.kind === 'DECOY') {
      this.decoysTriggered += 1
      this.streak = 0
      this.score -= DECOY_PENALTY
      events.push({ type: 'DECOY_TAG', target, points: -DECOY_PENALTY })
      return events
    }

    this.hits += 1
    this.streak += 1
    this.bestStreak = Math.max(this.bestStreak, this.streak)
    const points = TAG_POINTS + STREAK_BONUS_POINTS * Math.min(this.streak - 1, MAX_STREAK_BONUS_STEPS)
    this.score += points
    this.reactions[target.lane].push(this.clock - target.spawnedAt)
    events.push({ type: 'TAG', target, points, streak: this.streak })
    return events
  }

  spawn(kind: TargetKind, lane: Lane, now: number, offsetX = 0, offsetY = 0): Target | null {
    if (this.currentState !== 'PLAYING') return null

    const slot = this.freeSlot(lane)
    if (slot === null) return null

    const lifetime = kind === 'DECOY'
      ? DECOY_LIFETIME_MS
      : lerp(CHARGE_START_MS, CHARGE_END_MS, this.progressAt(now))
    const target: Target = {
      id: this.nextId++,
      kind,
      lane,
      slot,
      spawnedAt: now,
      expiresAt: now + lifetime,
      offsetX,
      offsetY,
    }
    this.activeTargets.push(target)
    return target
  }

  getMetrics(): RoundMetrics {
    const elapsed = this.clock - this.startedAt
    const shots = this.hits + this.misses + this.decoysTriggered

    return {
      score: this.score,
      hits: this.hits,
      misses: this.misses,
      decoysTriggered: this.decoysTriggered,
      hitsTaken: this.hitsTaken,
      bestStreak: this.bestStreak,
      avgReactionLeftMs: average(this.reactions.LEFT),
      avgReactionRightMs: average(this.reactions.RIGHT),
      exposurePercent: elapsed > 0 ? (this.exposedMs / elapsed) * 100 : 0,
      accuracyPercent: shots > 0 ? (this.hits / shots) * 100 : 0,
    }
  }

  private resetRound(): void {
    this.currentStance = 'CENTER'
    this.activeTargets = []
    this.nextId = 1
    this.startedAt = 0
    this.clock = 0
    this.nextSpawnAt = 0
    this.exposedMs = 0
    this.score = 0
    this.hits = 0
    this.misses = 0
    this.decoysTriggered = 0
    this.hitsTaken = 0
    this.streak = 0
    this.bestStreak = 0
    this.reactions = { LEFT: [], RIGHT: [] }
  }

  private advanceClock(to: number): void {
    if (to <= this.clock) return
    if (this.currentStance !== 'CENTER') this.exposedMs += to - this.clock
    this.clock = to
  }

  private progressAt(now: number): number {
    return Math.min(1, Math.max(0, (now - this.startedAt) / ROUND_DURATION_MS))
  }

  private freeSlot(lane: Lane): number | null {
    for (let slot = 0; slot < SLOTS_PER_LANE; slot += 1) {
      if (!this.activeTargets.some((target) => target.lane === lane && target.slot === slot)) return slot
    }
    return null
  }

  private spawnRandom(now: number): Target | null {
    const kind: TargetKind = this.rng() < DECOY_CHANCE ? 'DECOY' : 'HOSTILE'
    let lane: Lane = this.rng() < 0.5 ? 'LEFT' : 'RIGHT'
    if (this.freeSlot(lane) === null) lane = lane === 'LEFT' ? 'RIGHT' : 'LEFT'

    const interval = lerp(SPAWN_INTERVAL_START_MS, SPAWN_INTERVAL_END_MS, this.progressAt(now))
    this.nextSpawnAt = now + interval * (0.85 + this.rng() * 0.3)

    return this.spawn(kind, lane, now, this.rng() * 2 - 1, this.rng() * 2 - 1)
  }

  private expire(target: Target): GameEvent {
    this.remove(target)

    if (target.kind === 'DECOY') {
      this.score += DECOY_BONUS
      return { type: 'DECOY_BONUS', target, points: DECOY_BONUS }
    }

    if (this.currentStance === 'CENTER') return { type: 'COVERED', target }

    this.hitsTaken += 1
    this.streak = 0
    this.score -= DAMAGE_PENALTY
    return { type: 'DAMAGE', target, points: -DAMAGE_PENALTY }
  }

  private remove(target: Target): void {
    this.activeTargets = this.activeTargets.filter(({ id }) => id !== target.id)
  }
}
