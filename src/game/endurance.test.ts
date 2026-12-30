import { describe, expect, it } from 'vitest'
import {
  DAMAGE_PENALTY,
  GameEngine,
  HIT_GRACE_MS,
  MAX_ACTIVE_HOSTILES,
  rankGrade,
  ROUND_DURATION_MS,
  type GameEvent,
  type RoundMetrics,
} from './gameEngine'
import { compareEntries, Leaderboard, type EntryStorage } from './leaderboard'

const ROUNDS = 50
const FRAME_MS = 50
const NOON = new Date(2026, 11, 28, 12).getTime()

/** Small seeded generator so every run plays the same 50 rounds. */
function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const CLEAN_SLATE: RoundMetrics = {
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
}

function expectClean(engine: GameEngine): void {
  expect(engine.getMetrics()).toEqual(CLEAN_SLATE)
  expect(engine.bestReactionMs).toBeNull()
  expect(engine.targets).toEqual([])
  expect(engine.stance).toBe('CENTER')
  expect(engine.currentStreak).toBe(0)
}

/** A clumsy player: leans, tags, misses, clicks decoys, idles in cover and lingers in the open. */
function playRound(engine: GameEngine, startedAt: number, bot: () => number) {
  const events: GameEvent[] = []
  let lowestScore = 0
  let peakHostiles = 0
  engine.startRound(startedAt)

  for (let now = startedAt; engine.state === 'PLAYING'; now += FRAME_MS) {
    events.push(...engine.update(now))
    if (engine.state !== 'PLAYING') break
    peakHostiles = Math.max(peakHostiles, engine.targets.filter(({ kind }) => kind !== 'DECOY').length)

    const choice = bot()
    const target = engine.targets.at(0)
    if (choice < 0.05) events.push(...engine.setStance('CENTER', now))
    else if (choice < 0.2 && target) events.push(...engine.setStance(target.lane, now))
    else if (choice < 0.22) events.push(...engine.setStance(bot() < 0.5 ? 'LEFT' : 'RIGHT', now))
    else if (choice < 0.3 && target) events.push(...engine.shoot(target.id, now))
    else if (choice < 0.32) events.push(...engine.shoot(null, now))

    const { score } = engine.getMetrics()
    lowestScore = Math.min(lowestScore, score)
  }

  return { events, lowestScore, peakHostiles, metrics: engine.getMetrics(), bestReactionMs: engine.bestReactionMs }
}

function memoryStorage(): EntryStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
}

describe(`${ROUNDS}-round booth endurance`, () => {
  it('plays 50 rounds back to back without leaking state or corrupting the leaderboard', () => {
    const engineRng = { next: mulberry32(1) }
    const engine = new GameEngine({ rng: () => engineRng.next() })
    const storage = memoryStorage()
    let time = NOON
    const leaderboard = new Leaderboard({ storage, now: () => time })
    const totals = { hits: 0, misses: 0, decoys: 0, hitsTaken: 0 }
    const saved: string[] = []
    let startedAt = 1000

    for (let round = 0; round < ROUNDS; round += 1) {
      engineRng.next = mulberry32(100 + round)
      const played = playRound(engine, startedAt, mulberry32(500 + round))

      // A brand-new engine given the same inputs must agree exactly, so nothing carried over.
      const fresh = new GameEngine({ rng: mulberry32(100 + round) })
      expect(played).toEqual(playRound(fresh, startedAt, mulberry32(500 + round)))

      const { metrics, events, lowestScore, peakHostiles, bestReactionMs } = played
      expect(engine.state).toBe('RESULTS')
      expect(engine.timeRemainingMs).toBe(0)
      expect(engine.targets).toEqual([])
      expect(events.filter(({ type }) => type === 'ROUND_END')).toHaveLength(1)
      expect(lowestScore).toBe(0)
      expect(peakHostiles).toBeLessThanOrEqual(MAX_ACTIVE_HOSTILES)
      const damage = events.filter((event) => event.type === 'DAMAGE')
      expect(damage).toHaveLength(metrics.hitsTaken)
      damage.forEach((hit, index) => {
        expect(hit.points).toBe(-DAMAGE_PENALTY)
        if (index > 0) expect(hit.target.expiresAt - damage[index - 1].target.expiresAt).toBeGreaterThanOrEqual(HIT_GRACE_MS)
      })
      for (const value of Object.values(metrics)) {
        if (value !== null) expect(Number.isFinite(value)).toBe(true)
      }

      totals.hits += metrics.hits
      totals.misses += metrics.misses
      totals.decoys += metrics.decoysTriggered
      totals.hitsTaken += metrics.hitsTaken

      time += 60_000
      const entry = leaderboard.addEntry({
        initials: `P${round}`,
        score: metrics.score,
        grade: rankGrade(metrics.score, metrics.accuracyPercent),
        accuracyPercent: metrics.accuracyPercent,
        bestReactionMs,
        mode: round % 2 === 0 ? 'webcam' : 'keyboard',
      })
      saved.push(entry.id)
      expect(entry.score).toBe(metrics.score)
      expect(leaderboard.getRankForEntry(entry.id)).not.toBeNull()

      engine.reset()
      expect(engine.state).toBe('IDLE')
      expect(engine.timeRemainingMs).toBe(ROUND_DURATION_MS)
      expectClean(engine)
      expect(engine.phase).toBe('WARMUP')

      engine.startRound(startedAt + ROUND_DURATION_MS + 5000)
      expect(engine.timeRemainingMs).toBe(ROUND_DURATION_MS)
      expect(engine.cooldownRemainingMs(startedAt + ROUND_DURATION_MS + 5000)).toBe(0)
      expectClean(engine)
      startedAt += ROUND_DURATION_MS + 10_000
    }

    // The bot really exercised every path.
    for (const total of Object.values(totals)) expect(total).toBeGreaterThan(0)

    const ranked = leaderboard.getTopToday()
    expect(ranked).toHaveLength(ROUNDS)
    expect(new Set(ranked.map(({ id }) => id))).toEqual(new Set(saved))
    expect(ranked).toEqual([...ranked].sort(compareEntries))
    ranked.forEach((entry, index) => {
      expect(entry.score).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(entry.score)).toBe(true)
      expect(Number.isFinite(entry.accuracyPercent)).toBe(true)
      expect(leaderboard.getRankForEntry(entry.id)).toBe(index + 1)
    })

    const csv = leaderboard.exportCsv()
    expect(csv.trimEnd().split('\r\n')).toHaveLength(ROUNDS + 1)
    expect(csv).not.toContain('NaN')

    expect(leaderboard.clearToday()).toBe(ROUNDS)
    expect(leaderboard.getTopToday()).toEqual([])
    const reloaded = new Leaderboard({ storage, now: () => time })
    expect(reloaded.restoreLastCleared()).toBe(ROUNDS)
    expect(reloaded.getTopToday()).toEqual(ranked)
    expect(reloaded.exportCsv()).toBe(csv)
  })
})
