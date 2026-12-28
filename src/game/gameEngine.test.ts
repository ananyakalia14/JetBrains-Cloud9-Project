import { describe, expect, it } from 'vitest'
import {
  CHARGE_END_MS,
  CHARGE_START_MS,
  DECOY_LIFETIME_MS,
  GameEngine,
  ROUND_DURATION_MS,
  type GameEvent,
  type Lane,
  type Target,
} from './gameEngine'

function startedEngine(): GameEngine {
  const engine = new GameEngine({ autoSpawn: false })
  engine.startRound(0)
  return engine
}

function seededRng(seed: number): () => number {
  let value = seed
  return () => {
    value = (value * 48271) % 2147483647
    return value / 2147483647
  }
}

const types = (events: readonly GameEvent[]): string[] => events.map(({ type }) => type)

describe('cover mechanic', () => {
  it('cannot tag a Left-lane drone from CENTER or RIGHT', () => {
    const engine = startedEngine()
    const drone = engine.spawn('HOSTILE', 'LEFT', 100)!

    expect(types(engine.shoot(drone.id, 200))).toEqual(['BLOCKED'])
    engine.setStance('RIGHT', 250)
    expect(types(engine.shoot(drone.id, 300))).toEqual(['BLOCKED'])

    expect(engine.targets).toHaveLength(1)
    expect(engine.getMetrics()).toMatchObject({ score: 0, hits: 0, misses: 0 })
  })

  it('counts an exposed shot at empty space as a miss', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 100)

    expect(types(engine.shoot(null, 200))).toEqual(['MISS'])
    expect(engine.getMetrics()).toMatchObject({ misses: 1, accuracyPercent: 0 })
  })
})

describe('tagging hostiles', () => {
  it('updates score, streak and per-lane reaction times', () => {
    const engine = startedEngine()
    const tag = (lane: Lane, spawnAt: number, reaction: number): void => {
      const drone = engine.spawn('HOSTILE', lane, spawnAt)!
      engine.setStance(lane, spawnAt + 100)
      expect(types(engine.shoot(drone.id, spawnAt + reaction))).toEqual(['TAG'])
      engine.setStance('CENTER', spawnAt + reaction)
    }

    tag('LEFT', 1000, 400)
    expect(engine.getMetrics()).toMatchObject({ score: 100, hits: 1, avgReactionLeftMs: 400, avgReactionRightMs: null })

    tag('RIGHT', 2000, 700)
    tag('LEFT', 4000, 600)

    expect(engine.currentStreak).toBe(3)
    expect(engine.getMetrics()).toMatchObject({
      score: 100 + 110 + 120,
      hits: 3,
      bestStreak: 3,
      avgReactionLeftMs: 500,
      avgReactionRightMs: 700,
      accuracyPercent: 100,
    })
  })
})

describe('decoys', () => {
  it('penalizes clicking a decoy and breaks the streak', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.shoot(engine.spawn('HOSTILE', 'LEFT', 100)!.id, 300)
    const decoy = engine.spawn('DECOY', 'LEFT', 400)!

    expect(types(engine.shoot(decoy.id, 600))).toEqual(['DECOY_TAG'])
    expect(engine.currentStreak).toBe(0)
    expect(engine.getMetrics()).toMatchObject({ score: -50, decoysTriggered: 1, bestStreak: 1, accuracyPercent: 50 })
  })

  it('awards the discipline bonus for an ignored decoy, even while exposed', () => {
    const engine = startedEngine()
    engine.setStance('RIGHT', 0)
    engine.spawn('DECOY', 'RIGHT', 100)

    expect(types(engine.update(100 + DECOY_LIFETIME_MS))).toEqual(['DECOY_BONUS'])
    expect(engine.getMetrics()).toMatchObject({ score: 50, hitsTaken: 0 })
  })
})

describe('incoming fire', () => {
  it('does not damage a player behind CENTER cover', () => {
    const engine = startedEngine()
    engine.spawn('HOSTILE', 'LEFT', 100)

    expect(types(engine.update(3000))).toEqual(['COVERED'])
    expect(engine.getMetrics()).toMatchObject({ score: 0, hitsTaken: 0 })
  })

  it.each(['LEFT', 'RIGHT'] as const)('damages a player exposed %s and keeps the round running', (stance) => {
    const engine = startedEngine()
    engine.setStance(stance, 0)
    engine.spawn('HOSTILE', 'LEFT', 100)

    expect(types(engine.update(3000))).toEqual(['DAMAGE'])
    expect(engine.getMetrics()).toMatchObject({ score: -200, hitsTaken: 1 })
    expect(engine.state).toBe('PLAYING')
  })

  it('judges exposure at the moment of fire, not at the next frame', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.spawn('HOSTILE', 'LEFT', 0)

    expect(types(engine.setStance('CENTER', 3000))).toEqual(['DAMAGE'])
  })

  it('tightens the charge time late in the round', () => {
    const engine = startedEngine()
    const charge = (target: Target): number => target.expiresAt - target.spawnedAt

    expect(charge(engine.spawn('HOSTILE', 'LEFT', 0)!)).toBe(CHARGE_START_MS)
    expect(charge(engine.spawn('HOSTILE', 'RIGHT', ROUND_DURATION_MS)!)).toBe(CHARGE_END_MS)
  })
})

describe('round lifecycle', () => {
  it('ends at exactly 45 seconds with exposure measured over the round', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.setStance('CENTER', 9000)

    expect(types(engine.update(ROUND_DURATION_MS - 1))).toEqual([])
    expect(engine.state).toBe('PLAYING')
    expect(types(engine.update(ROUND_DURATION_MS + 500))).toEqual(['ROUND_END'])
    expect(engine.state).toBe('RESULTS')
    expect(engine.timeRemainingMs).toBe(0)
    expect(engine.getMetrics().exposurePercent).toBeCloseTo(20)
    expect(engine.shoot(null, ROUND_DURATION_MS + 600)).toEqual([])
  })

  it('resets everything on startRound()', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.shoot(engine.spawn('HOSTILE', 'LEFT', 100)!.id, 300)
    engine.shoot(null, 350)
    engine.spawn('HOSTILE', 'LEFT', 400)
    engine.update(3000)
    engine.spawn('DECOY', 'RIGHT', 3000)

    engine.startRound(100_000)

    expect(engine.state).toBe('PLAYING')
    expect(engine.stance).toBe('CENTER')
    expect(engine.targets).toEqual([])
    expect(engine.currentStreak).toBe(0)
    expect(engine.timeRemainingMs).toBe(ROUND_DURATION_MS)
    expect(engine.getMetrics()).toEqual({
      score: 0,
      hits: 0,
      misses: 0,
      decoysTriggered: 0,
      hitsTaken: 0,
      bestStreak: 0,
      avgReactionLeftMs: null,
      avgReactionRightMs: null,
      exposurePercent: 0,
      accuracyPercent: 0,
    })
  })

  it('moves between IDLE and CALIBRATING without simulating', () => {
    const engine = new GameEngine()
    expect(engine.state).toBe('IDLE')
    engine.beginCalibration()
    expect(engine.state).toBe('CALIBRATING')
    expect(engine.update(10_000)).toEqual([])
    engine.reset()
    expect(engine.state).toBe('IDLE')
  })
})

describe('spawner', () => {
  function spawns(seed: number, frameMs: number): Target[] {
    const engine = new GameEngine({ rng: seededRng(seed) })
    engine.startRound(0)
    const targets: Target[] = []
    for (let now = 0; engine.state === 'PLAYING'; now += frameMs) {
      for (const event of engine.update(now)) if (event.type === 'SPAWN') targets.push(event.target)
    }
    return targets
  }

  it('is deterministic for a seed regardless of frame rate', () => {
    expect(spawns(7, 16)).toEqual(spawns(7, 250))
  })

  it('uses both lanes and kinds and speeds up over the round', () => {
    const targets = spawns(7, 16)
    const countBetween = (from: number, to: number): number =>
      targets.filter(({ spawnedAt }) => spawnedAt >= from && spawnedAt < to).length

    expect(new Set(targets.map(({ lane }) => lane))).toEqual(new Set(['LEFT', 'RIGHT']))
    expect(new Set(targets.map(({ kind }) => kind))).toEqual(new Set(['HOSTILE', 'DECOY']))
    expect(countBetween(30_000, 45_000)).toBeGreaterThan(countBetween(0, 15_000))
  })
})
