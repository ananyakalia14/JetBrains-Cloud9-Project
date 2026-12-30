import type { LeanState } from '../vision/leanMath'

export type GameState = 'IDLE' | 'CALIBRATING' | 'PLAYING' | 'RESULTS'
export type Lane = 'LEFT' | 'RIGHT'
export type TargetKind = 'HOSTILE' | 'ARMORED' | 'OVERDRIVE' | 'DECOY'
export type RankGrade = 'S' | 'A' | 'B' | 'C'
export type GamePhase = 'WARMUP' | 'MIND GAMES' | 'CLUTCH TIME'

export interface Target {
  readonly id: number
  readonly kind: TargetKind
  readonly armorCracked: boolean
  readonly lane: Lane
  readonly slot: number
  readonly spawnedAt: number
  /** Hostiles fire at this time, decoys despawn. */
  readonly expiresAt: number
  /** Cosmetic placement inside the lane, -1..1. */
  readonly offsetX: number
  readonly offsetY: number
}

/** One spawn as it happened, timed from the start of the round, so it can be played again. */
export interface SpawnRecord {
  readonly atMs: number
  readonly kind: TargetKind
  readonly lane: Lane
  readonly slot: number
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
  readonly jiggleBonuses: number
}

export type GameEvent =
  | { readonly type: 'SPAWN'; readonly target: Target }
  | { readonly type: 'PHASE'; readonly phase: GamePhase }
  | { readonly type: 'TAG'; readonly target: Target; readonly points: number; readonly streak: number }
  | { readonly type: 'ARMOR_CRACK'; readonly target: Target; readonly points: number; readonly streak: number }
  | { readonly type: 'JIGGLE_BONUS'; readonly points: number }
  | { readonly type: 'DECOY_TAG'; readonly target: Target; readonly points: number }
  | { readonly type: 'DECOY_BONUS'; readonly target: Target; readonly points: number }
  /** A decoy left while the player was not looking at its lane. */
  | { readonly type: 'DECOY_EXPIRED'; readonly target: Target }
  | { readonly type: 'DAMAGE'; readonly target: Target; readonly points: number }
  /** A hostile fired without hitting: cover, the other lane, or the post-hit grace saved the player. */
  | { readonly type: 'COVERED'; readonly target: Target }
  | { readonly type: 'MISS'; readonly points: number }
  | { readonly type: 'BLOCKED' }
  | { readonly type: 'COOLDOWN' }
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
export const DAMAGE_PENALTY = 100
/** After a hit, nothing else can hit the player for this long. */
export const HIT_GRACE_MS = 650
export const MAX_ACTIVE_HOSTILES = 2
export const MISS_PENALTY = 20
export const MISSES_TO_BREAK_STREAK = 2
export const SHOT_COOLDOWN_MS = 220
export const ARMORED_CRACK_BONUS = 75
export const JIGGLE_BONUS_POINTS = 75
export const JIGGLE_WINDOW_MS = 900
export const OVERDRIVE_CHARGE_MS = 650

const RANKS: readonly { grade: RankGrade; score: number; accuracy: number }[] = [
  { grade: 'S', score: 3500, accuracy: 90 },
  { grade: 'A', score: 2500, accuracy: 75 },
  { grade: 'B', score: 1200, accuracy: 50 },
]

/** A grade needs both its score and its accuracy, so volume alone cannot buy a high rank. */
export function rankGrade(score: number, accuracyPercent: number): RankGrade {
  return RANKS.find((rank) => score >= rank.score && accuracyPercent >= rank.accuracy)?.grade ?? 'C'
}

const FIRST_SPAWN_DELAY_MS = 800
const SPAWN_INTERVAL_START_MS = 1600
const SPAWN_INTERVAL_END_MS = 750
const SPAWN_RETRY_MS = 100
const DECOY_CHANCE = 0.25
const ARMOR_CHANCE = 0.35
const PHASES: readonly { readonly atMs: number; readonly phase: GamePhase }[] = [
  { atMs: 0, phase: 'WARMUP' },
  { atMs: 15_000, phase: 'MIND GAMES' },
  { atMs: 30_000, phase: 'CLUTCH TIME' },
]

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
  private lastShotAt = -Infinity
  private lastHitAt = -Infinity
  private consecutiveMisses = 0
  private exposedMs = 0
  private score = 0
  private hits = 0
  private misses = 0
  private decoysTriggered = 0
  private hitsTaken = 0
  private streak = 0
  private bestStreak = 0
  private reactions: Record<Lane, number[]> = { LEFT: [], RIGHT: [] }
  private currentPhase: GamePhase = 'WARMUP'
  private nextPhaseIndex = 0
  private burstSchedule: number[] = []
  private burstCursor = 0
  private nextBurstAt = Infinity
  private burstsSpawned = 0
  private armoredSpawned = false
  private jiggleBonuses = 0
  private peekStartedAt: number | null = null
  private peekTaggedHostile = false
  private script: readonly SpawnRecord[] | null = null
  private scriptCursor = 0
  private spawned: SpawnRecord[] = []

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

  /** Every spawn of this round so far. */
  get spawnLog(): readonly SpawnRecord[] {
    return [...this.spawned]
  }

  get currentStreak(): number {
    return this.streak
  }

  get phase(): GamePhase {
    return this.currentPhase
  }

  get overdriveBurstsSpawned(): number {
    return this.burstsSpawned
  }

  /** Fastest single tag on either side. */
  get bestReactionMs(): number | null {
    const reactions = [...this.reactions.LEFT, ...this.reactions.RIGHT]
    return reactions.length > 0 ? Math.min(...reactions) : null
  }

  get timeRemainingMs(): number {
    if (this.currentState === 'RESULTS') return 0
    if (this.currentState !== 'PLAYING') return ROUND_DURATION_MS
    return Math.max(0, this.startedAt + ROUND_DURATION_MS - this.clock)
  }

  cooldownRemainingMs(now: number): number {
    if (this.currentState !== 'PLAYING') return 0
    return Math.max(0, this.lastShotAt + SHOT_COOLDOWN_MS - now)
  }

  beginCalibration(): void {
    this.resetRound()
    this.currentState = 'CALIBRATING'
  }

  reset(): void {
    this.resetRound()
    this.currentState = 'IDLE'
  }

  /**
   * With a `script`, that recorded round is played again: every drone arrives on time whatever the
   * player does, and nothing is left to chance.
   */
  startRound(now: number, script: readonly SpawnRecord[] | null = null): void {
    this.resetRound()
    this.currentState = 'PLAYING'
    this.startedAt = now
    this.clock = now
    if (script) {
      this.script = script
      return
    }
    this.nextSpawnAt = now + FIRST_SPAWN_DELAY_MS
    const burstCount = 1 + Math.floor(this.rng() * 2)
    this.burstSchedule = burstCount === 1 ? [now + 37_000] : [now + 33_000, now + 40_000]
    this.burstCursor = 0
    this.nextBurstAt = this.burstSchedule[0] ?? Infinity
  }

  setStance(stance: LeanState, now: number): GameEvent[] {
    const events = this.update(now)
    const previous = this.currentStance
    this.currentStance = stance
    if (previous === 'CENTER' && stance !== 'CENTER') {
      this.peekStartedAt = this.clock
      this.peekTaggedHostile = false
    } else if (previous !== 'CENTER' && stance === 'CENTER') {
      if (this.peekTaggedHostile && this.peekStartedAt !== null && this.clock - this.peekStartedAt < JIGGLE_WINDOW_MS) {
        this.score += JIGGLE_BONUS_POINTS
        this.jiggleBonuses += 1
        events.push({ type: 'JIGGLE_BONUS', points: JIGGLE_BONUS_POINTS })
      }
      this.peekStartedAt = null
      this.peekTaggedHostile = false
    }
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
      const scripted = this.script?.[this.scriptCursor]
      let spawnAt = this.autoSpawn ? this.nextSpawnAt : Infinity
      if (this.script) spawnAt = scripted ? this.startedAt + scripted.atMs : Infinity
      const phaseAt = this.nextPhaseIndex < PHASES.length
        ? this.startedAt + PHASES[this.nextPhaseIndex].atMs
        : Infinity
      const burstAt = this.autoSpawn && !this.script ? this.nextBurstAt : Infinity

      if (phaseAt <= until && phaseAt <= expiresAt && phaseAt <= spawnAt && phaseAt <= burstAt) {
        this.advanceClock(phaseAt)
        const phase = PHASES[this.nextPhaseIndex++].phase
        this.currentPhase = phase
        events.push({ type: 'PHASE', phase })
      } else if (expiring && expiresAt <= until && expiresAt <= spawnAt && expiresAt <= burstAt) {
        this.advanceClock(expiresAt)
        events.push(this.expire(expiring))
      } else if (burstAt <= until && burstAt < endsAt && burstAt <= spawnAt) {
        this.advanceClock(burstAt)
        const spawned = this.spawnOverdrive(burstAt)
        if (spawned) events.push({ type: 'SPAWN', target: spawned })
        else this.nextBurstAt = burstAt + SPAWN_RETRY_MS
      } else if (spawnAt <= until && spawnAt < endsAt) {
        this.advanceClock(spawnAt)
        const spawned = scripted ? this.spawnRecorded(scripted, spawnAt) : this.spawnRandom(spawnAt)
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

    // Rejected shots do not restart the cooldown, so mashing cannot lock the player out.
    if (this.clock - this.lastShotAt < SHOT_COOLDOWN_MS) {
      events.push({ type: 'COOLDOWN' })
      return events
    }
    this.lastShotAt = this.clock

    const target = this.activeTargets.find(({ id }) => id === targetId)
    if (!target) {
      this.misses += 1
      this.consecutiveMisses += 1
      if (this.consecutiveMisses >= MISSES_TO_BREAK_STREAK) this.streak = 0
      this.deduct(MISS_PENALTY)
      events.push({ type: 'MISS', points: -MISS_PENALTY })
      return events
    }

    if (target.lane !== this.currentStance) {
      events.push({ type: 'BLOCKED' })
      return events
    }

    this.consecutiveMisses = 0
    if (target.kind === 'DECOY') {
      this.remove(target)
      this.decoysTriggered += 1
      this.streak = 0
      this.deduct(DECOY_PENALTY)
      events.push({ type: 'DECOY_TAG', target, points: -DECOY_PENALTY })
      return events
    }

    this.hits += 1
    this.streak += 1
    this.bestStreak = Math.max(this.bestStreak, this.streak)
    const basePoints = TAG_POINTS + STREAK_BONUS_POINTS * Math.min(this.streak - 1, MAX_STREAK_BONUS_STEPS)
    this.reactions[target.lane].push(this.clock - target.spawnedAt)
    this.peekTaggedHostile = true

    if (target.kind === 'ARMORED' && !target.armorCracked) {
      const cracked = { ...target, armorCracked: true }
      this.activeTargets = this.activeTargets.map((active) => active.id === target.id ? cracked : active)
      const points = basePoints + ARMORED_CRACK_BONUS
      this.score += points
      events.push({ type: 'ARMOR_CRACK', target: cracked, points, streak: this.streak })
      return events
    }

    this.remove(target)
    const points = target.kind === 'OVERDRIVE' ? basePoints * 2 : basePoints
    this.score += points
    events.push({ type: 'TAG', target, points, streak: this.streak })
    return events
  }

  /** Returns `null` when the lane is full or the hostile limit is reached. */
  spawn(kind: TargetKind, lane: Lane, now: number, offsetX = 0, offsetY = 0): Target | null {
    if (this.currentState !== 'PLAYING') return null
    if (kind !== 'DECOY' && this.atHostileLimit()) return null

    const slot = this.freeSlot(lane)
    if (slot === null) return null

    return this.addTarget(kind, lane, slot, now, offsetX, offsetY)
  }

  private addTarget(kind: TargetKind, lane: Lane, slot: number, now: number, offsetX: number, offsetY: number): Target {
    const lifetime = kind === 'DECOY'
      ? DECOY_LIFETIME_MS
      : kind === 'OVERDRIVE'
        ? OVERDRIVE_CHARGE_MS
        : lerp(CHARGE_START_MS, CHARGE_END_MS, this.progressAt(now))
    const target: Target = {
      id: this.nextId++,
      kind,
      armorCracked: false,
      lane,
      slot,
      spawnedAt: now,
      expiresAt: now + lifetime,
      offsetX,
      offsetY,
    }
    this.activeTargets.push(target)
    this.spawned.push({ atMs: now - this.startedAt, kind, lane, slot, offsetX, offsetY })
    if (kind === 'OVERDRIVE') this.burstsSpawned += 1
    return target
  }

  /** Skips the lane and hostile limits: a slower challenger must not be spared any recorded drone. */
  private spawnRecorded({ kind, lane, slot, offsetX, offsetY }: SpawnRecord, now: number): Target {
    this.scriptCursor += 1
    const taken = this.activeTargets.some((target) => target.lane === lane && target.slot === slot)
    return this.addTarget(kind, lane, taken ? (this.freeSlot(lane) ?? slot) : slot, now, offsetX, offsetY)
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
      jiggleBonuses: this.jiggleBonuses,
    }
  }

  private resetRound(): void {
    this.currentStance = 'CENTER'
    this.activeTargets = []
    this.nextId = 1
    this.startedAt = 0
    this.clock = 0
    this.nextSpawnAt = 0
    this.lastShotAt = -Infinity
    this.lastHitAt = -Infinity
    this.consecutiveMisses = 0
    this.exposedMs = 0
    this.score = 0
    this.hits = 0
    this.misses = 0
    this.decoysTriggered = 0
    this.hitsTaken = 0
    this.streak = 0
    this.bestStreak = 0
    this.reactions = { LEFT: [], RIGHT: [] }
    this.currentPhase = 'WARMUP'
    this.nextPhaseIndex = 0
    this.burstSchedule = []
    this.burstCursor = 0
    this.nextBurstAt = Infinity
    this.burstsSpawned = 0
    this.armoredSpawned = false
    this.jiggleBonuses = 0
    this.peekStartedAt = null
    this.peekTaggedHostile = false
    this.script = null
    this.scriptCursor = 0
    this.spawned = []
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

  private atHostileLimit(): boolean {
    return this.activeTargets.filter(({ kind }) => kind !== 'DECOY').length >= MAX_ACTIVE_HOSTILES
  }

  private spawnRandom(now: number): Target | null {
    // Wait before rolling a kind, so retries do not skew the mix towards decoys. An overdue burst goes first.
    const burstDue = (this.burstSchedule[this.burstCursor] ?? Infinity) <= now
    if (burstDue || this.atHostileLimit()) {
      this.nextSpawnAt = now + SPAWN_RETRY_MS
      return null
    }

    const decoy = this.rng() < DECOY_CHANCE
    let kind: TargetKind = decoy ? 'DECOY' : 'HOSTILE'
    if (!decoy && this.currentPhase === 'MIND GAMES') {
      if (!this.armoredSpawned || this.rng() < ARMOR_CHANCE) {
        kind = 'ARMORED'
      }
    }
    let lane: Lane = this.rng() < 0.5 ? 'LEFT' : 'RIGHT'
    if (this.freeSlot(lane) === null) lane = lane === 'LEFT' ? 'RIGHT' : 'LEFT'

    const phasePace = this.currentPhase === 'CLUTCH TIME' ? 0.7 : this.currentPhase === 'MIND GAMES' ? 0.88 : 1
    const interval = lerp(SPAWN_INTERVAL_START_MS, SPAWN_INTERVAL_END_MS, this.progressAt(now)) * phasePace
    this.nextSpawnAt = now + interval * (0.85 + this.rng() * 0.3)

    const target = this.spawn(kind, lane, now, this.rng() * 2 - 1, this.rng() * 2 - 1)
    if (target?.kind === 'ARMORED') this.armoredSpawned = true
    return target
  }

  private spawnOverdrive(now: number): Target | null {
    let lane: Lane = this.rng() < 0.5 ? 'LEFT' : 'RIGHT'
    if (this.freeSlot(lane) === null) lane = lane === 'LEFT' ? 'RIGHT' : 'LEFT'
    const target = this.spawn('OVERDRIVE', lane, now, this.rng() * 2 - 1, this.rng() * 2 - 1)
    if (!target) return null
    this.burstCursor += 1
    this.nextBurstAt = this.burstSchedule[this.burstCursor] ?? Infinity
    return target
  }

  private expire(target: Target): GameEvent {
    this.remove(target)

    if (target.kind === 'DECOY') {
      // Holding fire only counts if the player saw the decoy.
      if (this.currentStance !== target.lane) return { type: 'DECOY_EXPIRED', target }
      this.score += DECOY_BONUS
      return { type: 'DECOY_BONUS', target, points: DECOY_BONUS }
    }

    if (!this.canBeHitBy(target)) return { type: 'COVERED', target }

    this.lastHitAt = this.clock
    this.hitsTaken += 1
    this.streak = 0
    this.deduct(DAMAGE_PENALTY)
    return { type: 'DAMAGE', target, points: -DAMAGE_PENALTY }
  }

  /** A drone in the other lane only hits a player who stayed out of cover for its whole telegraph. */
  private canBeHitBy(target: Target): boolean {
    if (this.currentStance === 'CENTER') return false
    if (this.clock - this.lastHitAt < HIT_GRACE_MS) return false
    return target.lane === this.currentStance || (this.peekStartedAt !== null && this.peekStartedAt <= target.spawnedAt)
  }

  private deduct(points: number): void {
    this.score = Math.max(0, this.score - points)
  }

  private remove(target: Target): void {
    this.activeTargets = this.activeTargets.filter(({ id }) => id !== target.id)
  }
}
