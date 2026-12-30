import { rankGrade, type RankGrade } from './gameEngine'
import { sanitizeInitials } from './results'

export const LEADERBOARD_KEY = 'lean-and-clear:leaderboard:v1'

export type PlayMode = 'webcam' | 'keyboard'

/** How a score was played, shown next to it so players can compare fairly. */
export const modeLabel = (mode: PlayMode): 'WEBCAM' | 'KEYBOARD' => (mode === 'webcam' ? 'WEBCAM' : 'KEYBOARD')

export interface LeaderboardEntry {
  readonly id: string
  readonly initials: string
  readonly score: number
  readonly grade: RankGrade
  readonly accuracyPercent: number
  readonly bestReactionMs: number | null
  readonly mode: PlayMode
  readonly timestamp: number
  readonly archetypeTitle?: string
  readonly isProBenchmark?: boolean
}

export type NewEntry = Omit<LeaderboardEntry, 'id' | 'timestamp' | 'isProBenchmark'>

export type EntryStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface LeaderboardOptions {
  /** `null` keeps everything in memory. */
  readonly storage?: EntryStorage | null
  readonly now?: () => number
}

interface BoardData {
  readonly days: Record<string, LeaderboardEntry[]>
  readonly pro: LeaderboardEntry | null
  readonly cleared: { readonly date: string; readonly entries: LeaderboardEntry[] } | null
}

const EMPTY: BoardData = { days: {}, pro: null, cleared: null }

export function localDateKey(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export const compareEntries = (a: LeaderboardEntry, b: LeaderboardEntry): number =>
  b.score - a.score || b.accuracyPercent - a.accuracyPercent || a.timestamp - b.timestamp

/** Reading `localStorage` itself throws when the browser blocks site data. */
function browserStorage(): EntryStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

const isEntry = (value: unknown): value is LeaderboardEntry => {
  const entry = value as Partial<LeaderboardEntry> | null
  return (
    typeof entry?.id === 'string' &&
    typeof entry.initials === 'string' &&
    Number.isFinite(entry.score) &&
    Number.isFinite(entry.accuracyPercent) &&
    Number.isFinite(entry.timestamp) &&
    (entry.archetypeTitle === undefined || typeof entry.archetypeTitle === 'string')
  )
}

const entryList = (value: unknown): LeaderboardEntry[] => (Array.isArray(value) ? value.filter(isEntry) : [])

function parse(raw: string | null): BoardData {
  try {
    const data = JSON.parse(raw ?? 'null') as Partial<BoardData> | null
    if (!data) return EMPTY
    return {
      days: Object.fromEntries(Object.entries(data.days ?? {}).map(([date, entries]) => [date, entryList(entries)])),
      pro: isEntry(data.pro) ? data.pro : null,
      cleared: data.cleared ? { date: String(data.cleared.date), entries: entryList(data.cleared.entries) } : null,
    }
  } catch {
    return EMPTY
  }
}

const finite = (value: number): number => (Number.isFinite(value) ? Math.max(0, value) : 0)

/**
 * Daily scores. Storage is re-read on every call so that other tabs stay in step. Once storage
 * fails, the in-memory copy takes over for the rest of the session.
 */
export class Leaderboard {
  private readonly now: () => number
  private storage: EntryStorage | null
  private memory: BoardData = EMPTY

  constructor({ storage = browserStorage(), now = Date.now }: LeaderboardOptions = {}) {
    this.storage = storage
    this.now = now
  }

  get isPersistent(): boolean {
    return this.storage !== null
  }

  get today(): string {
    return localDateKey(this.now())
  }

  addEntry(entry: NewEntry): LeaderboardEntry {
    const timestamp = this.now()
    const saved: LeaderboardEntry = {
      ...entry,
      id: `${timestamp.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      initials: sanitizeInitials(entry.initials),
      score: Math.round(finite(entry.score)),
      accuracyPercent: Math.min(100, finite(entry.accuracyPercent)),
      archetypeTitle: entry.archetypeTitle?.trim().slice(0, 40),
      timestamp,
    }
    const data = this.load()
    const date = localDateKey(timestamp)
    this.save({ ...data, days: { ...data.days, [date]: [...(data.days[date] ?? []), saved] } })
    return saved
  }

  getTopToday(limit = Infinity): LeaderboardEntry[] {
    return [...(this.load().days[this.today] ?? [])].sort(compareEntries).slice(0, limit)
  }

  /** 1-based rank among today's entries. */
  getRankForEntry(id: string): number | null {
    const index = this.getTopToday().findIndex((entry) => entry.id === id)
    return index < 0 ? null : index + 1
  }

  /** The benchmark is a target to beat. It is not ranked and survives daily resets. */
  setProBenchmark(name: string, score: number): LeaderboardEntry | null {
    const initials = sanitizeInitials(name)
    if (!initials || !Number.isFinite(score) || score < 0) return null

    const pro: LeaderboardEntry = {
      id: 'pro-benchmark',
      initials,
      score: Math.round(score),
      grade: rankGrade(score, 100),
      accuracyPercent: 100,
      bestReactionMs: null,
      mode: 'webcam',
      timestamp: this.now(),
      isProBenchmark: true,
    }
    this.save({ ...this.load(), pro })
    return pro
  }

  getProBenchmark(): LeaderboardEntry | null {
    return this.load().pro
  }

  clearProBenchmark(): void {
    this.save({ ...this.load(), pro: null })
  }

  exportCsv(): string {
    const rows = this.getTopToday().map((entry, index) => [
      index + 1,
      entry.initials,
      entry.score,
      entry.grade,
      Math.round(entry.accuracyPercent),
      entry.bestReactionMs === null ? '' : Math.round(entry.bestReactionMs),
      entry.mode,
      entry.archetypeTitle ?? '',
      new Date(entry.timestamp).toISOString(),
      entry.id,
    ])
    const header = ['rank', 'initials', 'score', 'grade', 'accuracy_percent', 'best_reaction_ms', 'mode', 'archetype_title', 'timestamp', 'id']
    return [header, ...rows].map((row) => row.join(',')).join('\r\n') + '\r\n'
  }

  /** Returns the number of entries removed. An empty board keeps the previous undo copy. */
  clearToday(): number {
    const data = this.load()
    const date = this.today
    const entries = data.days[date] ?? []
    if (entries.length === 0) return 0

    this.save({ ...data, days: { ...data.days, [date]: [] }, cleared: { date, entries } })
    return entries.length
  }

  get canRestore(): boolean {
    return this.load().cleared !== null
  }

  /** Brings back the last reset, keeping any scores saved since. Returns the number restored. */
  restoreLastCleared(): number {
    const data = this.load()
    if (!data.cleared) return 0

    const { date, entries } = data.cleared
    this.save({ ...data, days: { ...data.days, [date]: [...entries, ...(data.days[date] ?? [])] }, cleared: null })
    return entries.length
  }

  private load(): BoardData {
    if (!this.storage) return this.memory
    try {
      this.memory = parse(this.storage.getItem(LEADERBOARD_KEY))
    } catch {
      this.storage = null
    }
    return this.memory
  }

  private save(data: BoardData): void {
    this.memory = data
    try {
      this.storage?.setItem(LEADERBOARD_KEY, JSON.stringify(data))
    } catch {
      this.storage = null
    }
  }
}
