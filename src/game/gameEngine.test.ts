import { describe, expect, it } from 'vitest'
import {
  CHARGE_END_MS,
  CHARGE_START_MS,
  DAMAGE_PENALTY,
  HIT_GRACE_MS,
  JIGGLE_BONUS_POINTS,
  JIGGLE_WINDOW_MS,
  DECOY_LIFETIME_MS,
  GameEngine,
  MAX_ACTIVE_HOSTILES,
  MISS_PENALTY,
  rankGrade,
  ROUND_DURATION_MS,
  SHOT_COOLDOWN_MS,
  type GameEvent,
  type Lane,
  type SpawnRecord,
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

const types = (events: readonly GameEvent[]): string[] => events.filter(({ type }) => type !== 'PHASE').map(({ type }) => type)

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
    expect(engine.getMetrics()).toMatchObject({ score: 175, hits: 1, avgReactionLeftMs: 400, avgReactionRightMs: null, jiggleBonuses: 1 })

    tag('RIGHT', 2000, 700)
    tag('LEFT', 4000, 600)

    expect(engine.currentStreak).toBe(3)
    expect(engine.getMetrics()).toMatchObject({
      score: 100 + 110 + 120 + 3 * JIGGLE_BONUS_POINTS,
      hits: 3,
      jiggleBonuses: 3,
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
    expect(engine.getMetrics()).toMatchObject({ score: 0, decoysTriggered: 1, bestStreak: 1, accuracyPercent: 50 })
  })

  it('awards the discipline bonus for an ignored decoy, even while exposed', () => {
    const engine = startedEngine()
    engine.setStance('RIGHT', 0)
    engine.spawn('DECOY', 'RIGHT', 100)

    expect(types(engine.update(100 + DECOY_LIFETIME_MS))).toEqual(['DECOY_BONUS'])
    expect(engine.getMetrics()).toMatchObject({ score: 50, hitsTaken: 0 })
  })

  it.each(['CENTER', 'RIGHT'] as const)('pays nothing for a Left decoy the player never looked at (%s)', (stance) => {
    const engine = startedEngine()
    engine.setStance(stance, 0)
    engine.spawn('DECOY', 'LEFT', 100)

    expect(types(engine.update(100 + DECOY_LIFETIME_MS))).toEqual(['DECOY_EXPIRED'])
    expect(engine.getMetrics()).toMatchObject({ score: 0 })
  })

  it.each([1, 7, 42, 99])('scores zero for a full round with no input (seed %i)', (seed) => {
    const engine = new GameEngine({ rng: seededRng(seed) })
    engine.startRound(0)

    const events = engine.update(ROUND_DURATION_MS)
    expect(events.some(({ type }) => type === 'DECOY_EXPIRED')).toBe(true)
    expect(engine.getMetrics()).toMatchObject({ score: 0, hits: 0, misses: 0, hitsTaken: 0 })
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
    engine.setStance('LEFT', 0)
    for (const at of [0, 300, 600]) engine.shoot(engine.spawn('HOSTILE', 'LEFT', at)!.id, at + 10)
    engine.setStance(stance, 700)
    engine.spawn('HOSTILE', 'LEFT', 800)

    expect(types(engine.update(3000))).toEqual(['DAMAGE'])
    expect(DAMAGE_PENALTY).toBe(100)
    expect(engine.getMetrics()).toMatchObject({ score: 330 - 100, hitsTaken: 1 })
    expect(engine.currentStreak).toBe(0)
    expect(engine.state).toBe('PLAYING')
  })

  it('judges exposure at the moment of fire, not at the next frame', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.spawn('HOSTILE', 'LEFT', 0)

    expect(types(engine.setStance('CENTER', 3000))).toEqual(['DAMAGE'])
  })

  it.each(['LEFT', 'RIGHT'] as const)('always blocks fire from %s once the player is back in cover', (lane) => {
    const engine = startedEngine()
    engine.setStance(lane, 0)
    const drone = engine.spawn('HOSTILE', lane, 0)!
    engine.setStance('CENTER', drone.expiresAt - 1)

    expect(types(engine.update(drone.expiresAt))).toEqual(['COVERED'])
    expect(engine.getMetrics()).toMatchObject({ hitsTaken: 0 })
  })

  it('spares a player who leans the other way partway through a telegraph', () => {
    const engine = startedEngine()
    const drone = engine.spawn('HOSTILE', 'LEFT', 100)!
    engine.setStance('RIGHT', 101)

    expect(types(engine.update(drone.expiresAt))).toEqual(['COVERED'])
    expect(engine.getMetrics()).toMatchObject({ hitsTaken: 0 })
  })

  it('hits a player who leans into the lane just before it fires', () => {
    const engine = startedEngine()
    const drone = engine.spawn('HOSTILE', 'LEFT', 100)!
    engine.setStance('LEFT', drone.expiresAt - 1)

    expect(types(engine.update(drone.expiresAt))).toEqual(['DAMAGE'])
  })

  it.each([[HIT_GRACE_MS - 1, 1], [HIT_GRACE_MS, 2]] as const)(
    'gives 650ms of grace after a hit (second shot %ims later: %i hit(s))',
    (gap, hitsTaken) => {
      const engine = startedEngine()
      engine.setStance('LEFT', 0)
      const burst = (firesAt: number): void => {
        expect(engine.spawn('OVERDRIVE', 'LEFT', firesAt - 650)).not.toBeNull()
      }
      burst(1000)
      burst(1000 + gap)
      engine.update(3000)

      expect(HIT_GRACE_MS).toBe(650)
      expect(engine.getMetrics()).toMatchObject({ hitsTaken })
    },
  )

  it('allows two hostiles at once and still admits a decoy', () => {
    const engine = startedEngine()
    const first = engine.spawn('HOSTILE', 'LEFT', 0)!
    expect(engine.spawn('ARMORED', 'RIGHT', 0)).not.toBeNull()

    expect(MAX_ACTIVE_HOSTILES).toBe(2)
    expect(engine.spawn('HOSTILE', 'LEFT', 10)).toBeNull()
    expect(engine.spawn('OVERDRIVE', 'RIGHT', 10)).toBeNull()
    expect(engine.spawn('DECOY', 'RIGHT', 10)).not.toBeNull()

    engine.setStance('LEFT', 20)
    engine.shoot(first.id, 30)
    expect(engine.spawn('OVERDRIVE', 'LEFT', 40)).not.toBeNull()
  })

  it('tightens the charge time late in the round', () => {
    const engine = startedEngine()
    const charge = (target: Target): number => target.expiresAt - target.spawnedAt

    expect(charge(engine.spawn('HOSTILE', 'LEFT', 0)!)).toBe(CHARGE_START_MS)
    expect(charge(engine.spawn('HOSTILE', 'RIGHT', ROUND_DURATION_MS)!)).toBe(CHARGE_END_MS)
  })
})

describe('anti spam-click fairness', () => {
  it('ignores shots during the cooldown without extending it', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    const drone = engine.spawn('HOSTILE', 'LEFT', 0)!

    expect(types(engine.shoot(null, 100))).toEqual(['MISS'])
    for (const at of [110, 200, 100 + SHOT_COOLDOWN_MS - 1]) {
      expect(types(engine.shoot(drone.id, at))).toEqual(['COOLDOWN'])
    }
    expect(engine.cooldownRemainingMs(200)).toBe(120)
    expect(engine.getMetrics()).toMatchObject({ misses: 1, hits: 0 })

    expect(types(engine.shoot(drone.id, 100 + SHOT_COOLDOWN_MS))).toEqual(['TAG'])
  })

  it('does not start a cooldown for clicks from behind cover', () => {
    const engine = startedEngine()
    engine.shoot(null, 100)
    engine.setStance('LEFT', 110)

    expect(types(engine.shoot(null, 120))).toEqual(['MISS'])
  })

  it('charges 20 points per miss but only breaks the streak on the second in a row', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.shoot(engine.spawn('HOSTILE', 'LEFT', 0)!.id, 100)

    engine.shoot(null, 400)
    expect(MISS_PENALTY).toBe(20)
    expect(engine.currentStreak).toBe(1)
    expect(engine.getMetrics()).toMatchObject({ score: 100 - 20, bestStreak: 1, accuracyPercent: 50 })

    engine.shoot(null, 700)
    expect(engine.currentStreak).toBe(0)
    expect(engine.getMetrics()).toMatchObject({ score: 100 - 40, misses: 2 })
  })

  it('forgives an earlier miss once a tag lands', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.shoot(null, 100)
    engine.shoot(engine.spawn('HOSTILE', 'LEFT', 200)!.id, 400)
    engine.shoot(null, 700)

    expect(engine.currentStreak).toBe(1)
  })

  it('never drops the score below zero', () => {
    const engine = startedEngine()
    engine.setStance('LEFT', 0)
    engine.shoot(null, 100)
    engine.shoot(engine.spawn('DECOY', 'LEFT', 300)!.id, 400)
    engine.spawn('HOSTILE', 'LEFT', 500)
    engine.update(3000)

    expect(engine.getMetrics()).toMatchObject({ score: 0, misses: 1, decoysTriggered: 1, hitsTaken: 1 })
  })
})

describe('rank grade', () => {
  it.each([
    [3500, 90, 'S'],
    [5000, 89, 'A'],
    [2500, 75, 'A'],
    [2499, 100, 'B'],
    [1200, 50, 'B'],
    [4000, 40, 'C'],
    [0, 0, 'C'],
  ] as const)('grades score %i at %i%% accuracy as %s', (score, accuracy, grade) => {
    expect(rankGrade(score, accuracy)).toBe(grade)
  })

  it.each([1, 7, 42])('is S for a flawless round with seed %i', (seed) => {
    const engine = new GameEngine({ rng: seededRng(seed) })
    engine.startRound(0)
    for (let now = 0; engine.state === 'PLAYING'; now += 50) {
      engine.update(now)
      const drone = engine.targets.find((target) => target.kind === 'HOSTILE' && now - target.spawnedAt >= 300)
      if (!drone || engine.cooldownRemainingMs(now) > 0) continue
      engine.setStance(drone.lane, now)
      engine.shoot(drone.id, now)
      engine.setStance('CENTER', now)
    }

    const { score, accuracyPercent, hitsTaken } = engine.getMetrics()
    expect(hitsTaken).toBe(0)
    expect(rankGrade(score, accuracyPercent)).toBe('S')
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
    engine.shoot(null, 550)
    engine.spawn('HOSTILE', 'LEFT', 600)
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
      jiggleBonuses: 0,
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
    expect(new Set(targets.map(({ kind }) => kind))).toEqual(new Set(['HOSTILE', 'ARMORED', 'OVERDRIVE', 'DECOY']))
    expect(targets.some(({ kind, spawnedAt }) => kind === 'ARMORED' && spawnedAt >= 15_000 && spawnedAt < 30_000)).toBe(true)
    expect(targets.filter(({ kind }) => kind === 'OVERDRIVE').every(({ spawnedAt }) => spawnedAt >= 30_000)).toBe(true)
    expect(countBetween(30_000, 45_000)).toBeGreaterThan(countBetween(0, 15_000))
  })

  it('emits all three phase banners at their exact boundaries, even after a long frame', () => {
    const engine = new GameEngine({ autoSpawn: false })
    engine.startRound(1000)

    expect(engine.update(1000)).toEqual([{ type: 'PHASE', phase: 'WARMUP' }])
    expect(engine.update(16_000)).toEqual([{ type: 'PHASE', phase: 'MIND GAMES' }])
    expect(engine.update(31_000)).toEqual([{ type: 'PHASE', phase: 'CLUTCH TIME' }])
    expect(engine.phase).toBe('CLUTCH TIME')
  })

  it('never has more than two hostiles active, and still lands every scheduled burst', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      // The first roll of a round picks one or two bursts.
      const scheduled = 1 + Math.floor(seededRng(seed * 7919)() * 2)
      const engine = new GameEngine({ rng: seededRng(seed * 7919) })
      engine.startRound(0)
      let peak = 0
      for (let now = 0; engine.state === 'PLAYING'; now += 16) {
        engine.update(now)
        peak = Math.max(peak, engine.targets.filter(({ kind }) => kind !== 'DECOY').length)
      }
      expect(peak).toBeLessThanOrEqual(MAX_ACTIVE_HOSTILES)
      expect(engine.overdriveBurstsSpawned).toBe(scheduled)
    }
  })

  it('schedules one or two double-point Overdrive burst drones late in the round', () => {
    const engine = new GameEngine({ rng: seededRng(7) })
    engine.startRound(0)
    const events = engine.update(ROUND_DURATION_MS)
    const bursts = events.filter((event) => event.type === 'SPAWN' && event.target.kind === 'OVERDRIVE')

    expect(bursts.length).toBeGreaterThanOrEqual(1)
    expect(bursts.length).toBeLessThanOrEqual(2)
    expect(bursts.every((event) => event.type === 'SPAWN' && event.target.expiresAt - event.target.spawnedAt === 650)).toBe(true)
  })
})

describe('recorded spawns for a friend challenge', () => {
  type Play = 'IDLE' | 'SHARP' | 'WILD'

  function playRound(engine: GameEngine, startedAt: number, play: Play, script: readonly SpawnRecord[] | null = null) {
    const spawned: Target[] = []
    engine.startRound(startedAt, script)
    for (let now = startedAt; engine.state === 'PLAYING'; now += 50) {
      const events = engine.update(now)
      if (play === 'SHARP') {
        const drone = engine.targets.find(({ kind }) => kind !== 'DECOY')
        if (drone) events.push(...engine.setStance(drone.lane, now), ...engine.shoot(drone.id, now))
      } else if (play === 'WILD') {
        events.push(...engine.setStance(now % 300 < 150 ? 'LEFT' : 'RIGHT', now), ...engine.shoot(null, now))
      }
      for (const event of events) if (event.type === 'SPAWN') spawned.push(event.target)
    }
    return spawned.map(({ kind, lane, offsetX, offsetY, spawnedAt, expiresAt }) => ({
      kind,
      lane,
      offsetX,
      offsetY,
      atMs: Math.round(spawnedAt - startedAt),
      lifetimeMs: Math.round(expiresAt - spawnedAt),
    }))
  }

  it.each(['IDLE', 'SHARP', 'WILD'] as const)('gives a %s challenger the same drones at the same times', (play) => {
    const first = new GameEngine({ rng: seededRng(11) })
    const original = playRound(first, 0, 'SHARP')
    const script = first.spawnLog

    // A different random source and a fractional start time, as on a real second round.
    const second = new GameEngine({ rng: seededRng(999) })
    expect(playRound(second, 812_345.678, play, script)).toEqual(original)
    expect(original.length).toBeGreaterThan(30)
  })

  it('never drops a recorded drone because slots or the hostile limit are taken', () => {
    const drone = { atMs: 100, kind: 'HOSTILE', lane: 'LEFT', slot: 0, offsetX: 0, offsetY: 0 } as const
    const engine = new GameEngine()
    engine.startRound(0, [drone, drone, drone])
    engine.update(100)

    expect(engine.targets).toHaveLength(3)
    expect(engine.targets.map(({ slot }) => slot)).toEqual([0, 1, 0])
  })

  it('keeps its own copy of the log and goes back to random spawns next round', () => {
    const engine = new GameEngine({ rng: seededRng(3) })
    engine.startRound(0)
    engine.update(ROUND_DURATION_MS)
    const script = engine.spawnLog

    engine.startRound(0, [])
    engine.update(ROUND_DURATION_MS)
    expect(engine.spawnLog).toEqual([])
    expect(script.length).toBeGreaterThan(0)

    engine.startRound(0)
    engine.update(ROUND_DURATION_MS)
    expect(engine.spawnLog.length).toBeGreaterThan(0)
  })
})

describe('new tactical mechanics', () => {
  it('cracks an armored shield for bonus points, then shatters it on the next crisp tag', () => {
    const engine = startedEngine()
    const armored = engine.spawn('ARMORED', 'LEFT', 100)!
    engine.setStance('LEFT', 100)

    expect(types(engine.shoot(armored.id, 300))).toEqual(['ARMOR_CRACK'])
    expect(engine.targets[0]).toMatchObject({ id: armored.id, armorCracked: true })
    expect(engine.getMetrics()).toMatchObject({ score: 100 + 75, hits: 1 })

    expect(types(engine.shoot(armored.id, 520))).toEqual(['TAG'])
    expect(engine.targets).toEqual([])
    expect(engine.getMetrics()).toMatchObject({ score: 100 + 75 + 110, hits: 2, bestStreak: 2 })
  })

  it('awards double points for an Overdrive tag', () => {
    const engine = startedEngine()
    const burst = engine.spawn('OVERDRIVE', 'RIGHT', 100)!
    engine.setStance('RIGHT', 100)

    expect(engine.shoot(burst.id, 300).find((event) => event.type === 'TAG')).toMatchObject({ points: 200 })
    expect(engine.getMetrics().score).toBe(200)
  })

  it.each([[JIGGLE_WINDOW_MS - 1, 1], [JIGGLE_WINDOW_MS, 0]] as const)(
    'awards the jiggle bonus only when return-to-cover takes under 900ms (%ims)',
    (peekDuration, bonusCount) => {
      const engine = startedEngine()
      engine.setStance('LEFT', 1000)
      const hostile = engine.spawn('HOSTILE', 'LEFT', 1000)!
      engine.shoot(hostile.id, 1300)

      const returnEvents = engine.setStance('CENTER', 1000 + peekDuration)
      expect(returnEvents.some((event) => event.type === 'JIGGLE_BONUS')).toBe(bonusCount === 1)
      expect(engine.getMetrics()).toMatchObject({ jiggleBonuses: bonusCount })
      expect(engine.getMetrics().score).toBe(100 + (bonusCount ? JIGGLE_BONUS_POINTS : 0))
    },
  )
})
