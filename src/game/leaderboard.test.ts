import { describe, expect, it } from 'vitest'
import { createSnapshot, NEW_TOP_HOLD_MS, STALE_ROUND_MS, StatusPill } from '../board/sync'
import { Leaderboard, LEADERBOARD_KEY, localDateKey, type EntryStorage, type NewEntry } from './leaderboard'

const NOON = new Date(2026, 11, 28, 12).getTime()

const entry = (initials: string, score: number, accuracyPercent = 50): NewEntry => ({
  initials,
  score,
  grade: 'C',
  accuracyPercent,
  bestReactionMs: 420,
  mode: 'keyboard',
})

function memoryStorage(): EntryStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
}

function setup(storage: EntryStorage | null = memoryStorage()) {
  const clock = { time: NOON }
  const board = new Leaderboard({ storage, now: () => clock.time++ })
  return { board, clock, storage }
}

const initialsOf = (board: Leaderboard): string[] => board.getTopToday().map(({ initials }) => initials)

describe('Leaderboard', () => {
  it('sorts by score, then accuracy, then who got there first', () => {
    const { board } = setup()
    board.addEntry(entry('LOW', 100, 99))
    board.addEntry(entry('OLD', 500, 60))
    board.addEntry(entry('NEW', 500, 60))
    const sharp = board.addEntry(entry('ACC', 500, 80))

    expect(initialsOf(board)).toEqual(['ACC', 'OLD', 'NEW', 'LOW'])
    expect(board.getTopToday(2)).toHaveLength(2)
    expect(board.getRankForEntry(sharp.id)).toBe(1)
    expect(board.getRankForEntry('missing')).toBeNull()
  })

  it('cleans up initials and unusable numbers', () => {
    const { board } = setup()

    expect(board.addEntry(entry('a-b1x', Number.NaN, 250))).toMatchObject({
      initials: 'AB1',
      score: 0,
      accuracyPercent: 100,
    })
  })

  it('persists across instances and starts fresh each local day', () => {
    const { board, clock, storage } = setup()
    board.addEntry(entry('AAA', 100))

    expect(initialsOf(new Leaderboard({ storage, now: () => clock.time }))).toEqual(['AAA'])
    expect(localDateKey(NOON)).toBe('2026-12-28')

    clock.time += 24 * 60 * 60 * 1000
    expect(board.getTopToday()).toEqual([])
  })

  it('persists an archetype title while keeping older entries compatible', () => {
    const { board, storage } = setup()
    board.addEntry({ ...entry('ACE', 500), archetypeTitle: 'DUAL-LANE SURGEON' })
    board.addEntry(entry('OLD', 400))

    const restored = new Leaderboard({ storage, now: () => NOON }).getTopToday()
    expect(restored[0].archetypeTitle).toBe('DUAL-LANE SURGEON')
    expect(restored[1].archetypeTitle).toBeUndefined()
  })

  it('falls back to memory when storage is blocked', () => {
    const blocked = (): never => {
      throw new Error('SecurityError')
    }
    const { board } = setup({ getItem: blocked, setItem: blocked })
    board.addEntry(entry('AAA', 100))
    board.addEntry(entry('BBB', 200))

    expect(initialsOf(board)).toEqual(['BBB', 'AAA'])
    expect(board.isPersistent).toBe(false)
  })

  it('keeps scores when only writing fails', () => {
    const { board } = setup({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    })
    board.addEntry(entry('AAA', 100))

    expect(initialsOf(board)).toEqual(['AAA'])
  })

  it('survives corrupted storage', () => {
    const { board, storage } = setup()
    storage!.setItem(LEADERBOARD_KEY, '{not json')

    expect(board.getTopToday()).toEqual([])
    board.addEntry(entry('AAA', 100))
    expect(initialsOf(board)).toEqual(['AAA'])
  })

  it('exports today as CSV in rank order', () => {
    const { board } = setup()
    board.addEntry(entry('AAA', 100))
    board.addEntry({ ...entry('BBB', 200, 66.6), bestReactionMs: null, mode: 'webcam' })
    const lines = board.exportCsv().trimEnd().split('\r\n')

    expect(lines[0]).toBe('rank,initials,score,grade,accuracy_percent,best_reaction_ms,mode,archetype_title,timestamp,id')
    expect(lines[1]).toMatch(/^1,BBB,200,C,67,,webcam,,2026-/)
    expect(lines[2]).toMatch(/^2,AAA,100,C,50,420,keyboard,,2026-/)
  })

  it('undoes a reset without losing scores saved since', () => {
    const { board } = setup()
    board.addEntry(entry('AAA', 100))
    board.addEntry(entry('BBB', 200))

    expect(board.clearToday()).toBe(2)
    expect(board.getTopToday()).toEqual([])
    expect(board.clearToday()).toBe(0)

    board.addEntry(entry('CCC', 150))
    expect(board.restoreLastCleared()).toBe(2)
    expect(initialsOf(board)).toEqual(['BBB', 'CCC', 'AAA'])
    expect(board.restoreLastCleared()).toBe(0)
  })

  it('keeps the pro benchmark out of the rankings and through a reset', () => {
    const { board } = setup()
    board.addEntry(entry('AAA', 100))

    expect(board.setProBenchmark('c9', 4200)).toMatchObject({ initials: 'C9', score: 4200, isProBenchmark: true })
    expect(board.setProBenchmark('', 10)).toBeNull()
    expect(board.setProBenchmark('ABC', Number.NaN)).toBeNull()

    board.clearToday()
    expect(board.getProBenchmark()?.score).toBe(4200)
    expect(board.getTopToday()).toEqual([])

    board.clearProBenchmark()
    expect(board.getProBenchmark()).toBeNull()
  })
})

describe('live board sync', () => {
  it('sends the top 10 and marks the newest score', () => {
    const { board } = setup()
    for (let index = 0; index < 11; index += 1) board.addEntry(entry('AAA', 1000 - index))
    const latest = board.addEntry(entry('NEW', 2000))
    const snapshot = createSnapshot(board)

    expect(snapshot.entries).toHaveLength(10)
    expect(snapshot.newestId).toBe(latest.id)
  })

  it('holds a new #1 until it times out or the next round starts', () => {
    const pill = new StatusPill()
    pill.receive({ status: 'NEW_TOP', at: 1000 })
    pill.receive({ status: 'READY', at: 1500 })

    expect(pill.current(2000)).toBe('NEW_TOP')
    expect(pill.current(1000 + NEW_TOP_HOLD_MS)).toBe('READY')

    pill.receive({ status: 'IN_PROGRESS', at: 3000 })
    expect(pill.current(3001)).toBe('IN_PROGRESS')
    expect(pill.current(3000 + STALE_ROUND_MS)).toBe('READY')
  })
})
