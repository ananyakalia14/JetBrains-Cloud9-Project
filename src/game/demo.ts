import { GameEngine, type GameEvent, type Lane, type Target } from './gameEngine'
import type { LeanState } from '../vision/leanMath'

const CYCLE_MS = 7000

type DemoAction =
  | { readonly at: number; readonly type: 'SPAWN'; readonly kind: 'HOSTILE' | 'DECOY'; readonly lane: Lane }
  | { readonly at: number; readonly type: 'STANCE'; readonly stance: LeanState }
  | { readonly at: number; readonly type: 'SHOOT'; readonly target: 'LEFT' | 'RIGHT' }

const SCRIPT: readonly DemoAction[] = [
  { at: 0, type: 'SPAWN', kind: 'HOSTILE', lane: 'LEFT' },
  { at: 350, type: 'STANCE', stance: 'LEFT' },
  { at: 650, type: 'SHOOT', target: 'LEFT' },
  { at: 1000, type: 'STANCE', stance: 'CENTER' },
  // Early enough that the decoy leaves while the bot is still looking at its lane.
  { at: 1200, type: 'SPAWN', kind: 'DECOY', lane: 'RIGHT' },
  { at: 2050, type: 'STANCE', stance: 'RIGHT' },
  { at: 2150, type: 'SPAWN', kind: 'HOSTILE', lane: 'RIGHT' },
  { at: 2550, type: 'SHOOT', target: 'RIGHT' },
  { at: 2900, type: 'STANCE', stance: 'CENTER' },
]

/** A deterministic, isolated booth attract loop. Its score is never submitted or persisted. */
export class AttractDemo {
  readonly engine = new GameEngine({ autoSpawn: false, rng: () => 0.5 })
  private cycleStartedAt: number | null = null
  private actionIndex = 0
  private currentStance: LeanState = 'CENTER'
  private leftTarget: Target | null = null
  private rightTarget: Target | null = null

  get stance(): LeanState {
    return this.currentStance
  }

  reset(now: number): void {
    this.engine.reset()
    this.startCycle(now)
  }

  tick(now: number): GameEvent[] {
    if (this.cycleStartedAt === null) this.startCycle(now)
    const events: GameEvent[] = []

    while (now - this.cycleStartedAt! >= CYCLE_MS) {
      const boundary = this.cycleStartedAt! + CYCLE_MS
      events.push(...this.runUntil(boundary))
      this.startCycle(boundary)
    }
    events.push(...this.runUntil(now))
    return events
  }

  private startCycle(now: number): void {
    this.engine.reset()
    this.engine.startRound(now)
    this.cycleStartedAt = now
    this.actionIndex = 0
    this.currentStance = 'CENTER'
    this.leftTarget = null
    this.rightTarget = null
    this.engine.setStance('CENTER', now)
  }

  private runUntil(now: number): GameEvent[] {
    const events: GameEvent[] = []
    while (this.actionIndex < SCRIPT.length) {
      const action = SCRIPT[this.actionIndex]
      const actionAt = this.cycleStartedAt! + action.at
      if (actionAt > now) break
      events.push(...this.engine.update(actionAt))
      this.actionIndex += 1

      if (action.type === 'SPAWN') {
        const target = this.engine.spawn(action.kind, action.lane, actionAt, action.lane === 'LEFT' ? -0.15 : 0.15)
        if (target?.kind === 'HOSTILE' && action.lane === 'LEFT') this.leftTarget = target
        if (target?.kind === 'HOSTILE' && action.lane === 'RIGHT') this.rightTarget = target
        if (target) events.push({ type: 'SPAWN', target })
      } else if (action.type === 'STANCE') {
        this.currentStance = action.stance
        events.push(...this.engine.setStance(action.stance, actionAt))
      } else {
        const target = action.target === 'LEFT' ? this.leftTarget : this.rightTarget
        events.push(...this.engine.shoot(target?.id ?? null, actionAt))
        if (action.target === 'LEFT') this.leftTarget = null
        else this.rightTarget = null
      }
    }
    events.push(...this.engine.update(now))
    return events
  }
}