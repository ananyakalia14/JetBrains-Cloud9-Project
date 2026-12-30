import { LEADERBOARD_KEY, type Leaderboard, type LeaderboardEntry } from '../game/leaderboard'

export const CHANNEL_NAME = 'lean-and-clear-booth'
export const STATUS_KEY = 'lean-and-clear:status'
export const LIVE_KEY = 'lean-and-clear:live'
/** A live round that has not reported for this long is taken off the board. */
export const LIVE_STALE_MS = 3000
export const BOARD_SIZE = 10
export const NEW_TOP_HOLD_MS = 12_000
/** A round that "runs" longer than this belongs to a game tab that was closed or crashed. */
export const STALE_ROUND_MS = 120_000

export type BoothStatus = 'READY' | 'IN_PROGRESS' | 'NEW_TOP'

export interface StatusStamp {
  readonly status: BoothStatus
  readonly at: number
}

export interface BoardSnapshot {
  readonly date: string
  readonly entries: readonly LeaderboardEntry[]
  readonly pro: LeaderboardEntry | null
  readonly newestId: string | null
}

/** What spectators see while someone plays. Numbers only, nothing from the camera. */
export interface LiveRound {
  readonly at: number
  readonly score: number
  readonly streak: number
  readonly remainingMs: number
  /** Points ahead of the straight-line pace to the pro or today's leader. */
  readonly pace: { readonly label: string; readonly delta: number } | null
  /** The score to beat in a friend challenge. */
  readonly target: number | null
}

/** Messages carry the whole snapshot, so the board works even when storage is blocked. */
export type BoothMessage =
  | { readonly type: 'hello' }
  | { readonly type: 'live'; readonly live: LiveRound }
  | { readonly type: 'state'; readonly stamp: StatusStamp; readonly snapshot: BoardSnapshot }

const isBoothStatus = (status: unknown): status is BoothStatus =>
  status === 'READY' || status === 'IN_PROGRESS' || status === 'NEW_TOP'

function isLiveRound(value: unknown): value is LiveRound {
  const live = value as LiveRound | null
  return (
    !!live &&
    [live.at, live.score, live.streak, live.remainingMs].every((number) => Number.isFinite(number) && number >= 0) &&
    (live.pace === null || (typeof live.pace?.label === 'string' && Number.isFinite(live.pace.delta))) &&
    (live.target === null || Number.isFinite(live.target))
  )
}

/** Holds the round currently on the big screen. */
export class LiveFeed {
  private latest: LiveRound | null = null
  private endedAt = 0

  receive(live: LiveRound): void {
    if (live.at <= this.endedAt || (this.latest && live.at < this.latest.at)) return
    this.latest = live
  }

  /** The round reported finished at `at`; anything sent before then is history. */
  end(at: number): void {
    this.endedAt = Math.max(this.endedAt, at)
    if (this.latest && this.latest.at <= this.endedAt) this.latest = null
  }

  current(now: number): LiveRound | null {
    return this.latest && now - this.latest.at < LIVE_STALE_MS ? this.latest : null
  }
}

export function paceHeadline({ label, delta }: NonNullable<LiveRound['pace']>): { readonly label: string; readonly value: string } {
  return { label: `${delta >= 0 ? 'AHEAD OF' : 'BEHIND'} ${label}`, value: `${delta >= 0 ? '+' : ''}${delta}` }
}

export function createSnapshot(leaderboard: Leaderboard): BoardSnapshot {
  const all = leaderboard.getTopToday()
  const newest = all.reduce<LeaderboardEntry | null>(
    (latest, entry) => (latest === null || entry.timestamp > latest.timestamp ? entry : latest),
    null,
  )
  return {
    date: leaderboard.today,
    entries: all.slice(0, BOARD_SIZE),
    pro: leaderboard.getProBenchmark(),
    newestId: newest?.id ?? null,
  }
}

/** Tracks what the status pill shows. A new #1 stays up for a while after the player leaves. */
export class StatusPill {
  private latest: StatusStamp = { status: 'READY', at: 0 }
  private newTopAt: number | null = null

  receive(stamp: StatusStamp): void {
    this.latest = stamp
    if (stamp.status === 'NEW_TOP') this.newTopAt = stamp.at
    else if (stamp.status === 'IN_PROGRESS') this.newTopAt = null
  }

  current(now: number): BoothStatus {
    if (this.latest.status === 'IN_PROGRESS' && now - this.latest.at < STALE_ROUND_MS) return 'IN_PROGRESS'
    return this.newTopAt !== null && now - this.newTopAt < NEW_TOP_HOLD_MS ? 'NEW_TOP' : 'READY'
  }
}

export function readStatus(): StatusStamp | null {
  try {
    const stamp = JSON.parse(localStorage.getItem(STATUS_KEY) ?? 'null') as StatusStamp | null
    return stamp && isBoothStatus(stamp.status) && Number.isFinite(stamp.at) ? stamp : null
  } catch {
    return null
  }
}

export function readLive(): LiveRound | null {
  try {
    const live: unknown = JSON.parse(localStorage.getItem(LIVE_KEY) ?? 'null')
    return isLiveRound(live) ? live : null
  } catch {
    return null
  }
}

export const isBoothKey = (key: string | null): boolean =>
  key === null || key === LEADERBOARD_KEY || key === STATUS_KEY || key === LIVE_KEY

export function openChannel(onMessage: (message: BoothMessage) => void): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null

  try {
    const channel = new BroadcastChannel(CHANNEL_NAME)
    channel.addEventListener('message', (event: MessageEvent<BoothMessage>) => {
      const message = event.data
      if (message?.type === 'hello') onMessage(message)
      else if (message?.type === 'live') {
        if (isLiveRound(message.live)) onMessage(message)
      }
      else if (
        message?.type === 'state' &&
        isBoothStatus(message.stamp?.status) &&
        Number.isFinite(message.stamp.at) &&
        Array.isArray(message.snapshot?.entries)
      ) {
        onMessage(message)
      }
    })
    return channel
  } catch {
    return null
  }
}

export interface BoothPublisher {
  (status?: BoothStatus): void
  live(round: Omit<LiveRound, 'at'>): void
  close(): void
}

/** Game side: announces every change and answers boards that open later. */
export function createPublisher(leaderboard: Leaderboard): BoothPublisher {
  let stamp: StatusStamp = { status: 'READY', at: Date.now() }
  let channel: BroadcastChannel | null = null
  const receive = (message: BoothMessage): void => {
    if (message.type === 'hello') send()
  }
  const ensureChannel = (): BroadcastChannel | null => {
    channel ??= openChannel(receive)
    return channel
  }
  const send = (): void => ensureChannel()?.postMessage({ type: 'state', stamp, snapshot: createSnapshot(leaderboard) })
  ensureChannel()

  const publisher: BoothPublisher = (status) => {
    if (status) {
      stamp = { status, at: Date.now() }
      try {
        localStorage.setItem(STATUS_KEY, JSON.stringify(stamp))
      } catch {
        // Blocked storage leaves BroadcastChannel as the only route.
      }
    }
    send()
  }
  publisher.live = (round) => {
    const live: LiveRound = { ...round, at: Date.now() }
    try {
      localStorage.setItem(LIVE_KEY, JSON.stringify(live))
    } catch {
      // Blocked storage leaves BroadcastChannel as the only route.
    }
    ensureChannel()?.postMessage({ type: 'live', live })
  }
  publisher.close = () => {
    channel?.close()
    channel = null
  }
  return publisher
}
