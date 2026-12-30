import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPublisher, LIVE_KEY, LIVE_STALE_MS, LiveFeed, openChannel, paceHeadline, readLive, type LiveRound } from './sync'
import { Leaderboard } from '../game/leaderboard'

const round: LiveRound = { at: 1000, score: 320, streak: 3, remainingMs: 21_500, pace: { label: 'PRO', delta: -40 }, target: null }

describe('live spectator feed', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows the newest update and ignores an older one that arrives late', () => {
    const feed = new LiveFeed()
    feed.receive(round)
    feed.receive({ ...round, at: 900, score: 1 })

    expect(feed.current(1100)?.score).toBe(320)
  })

  it('drops a round that stops reporting, and recovers when updates return', () => {
    const feed = new LiveFeed()
    feed.receive(round)

    expect(feed.current(1000 + LIVE_STALE_MS - 1)).not.toBeNull()
    expect(feed.current(1000 + LIVE_STALE_MS)).toBeNull()
    feed.receive({ ...round, at: 9000 })
    expect(feed.current(9001)).not.toBeNull()
  })

  it('does not bring a finished round back when its last update is delivered twice', () => {
    const feed = new LiveFeed()
    feed.receive(round)
    feed.end(1200)
    feed.receive(round)

    expect(feed.current(1201)).toBeNull()
    feed.receive({ ...round, at: 1300 })
    expect(feed.current(1301)).not.toBeNull()
  })

  it('words the pace for a crowd', () => {
    expect(paceHeadline({ label: 'PRO', delta: 180 })).toEqual({ label: 'AHEAD OF PRO', value: '+180' })
    expect(paceHeadline({ label: '#1', delta: -120 })).toEqual({ label: 'BEHIND #1', value: '-120' })
  })

  it('reaches the board over both the channel and storage', () => {
    const posted: unknown[] = []
    const stored = new Map<string, string>()
    vi.stubGlobal('BroadcastChannel', class extends EventTarget {
      postMessage(message: unknown) {
        posted.push(message)
      }
      close() {}
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    })
    const { at: _, ...update } = round

    createPublisher(new Leaderboard({ storage: null })).live(update)

    expect(posted.at(-1)).toMatchObject({ type: 'live', live: update })
    expect(readLive()).toMatchObject(update)
  })

  it('accepts valid channel updates and rejects malformed ones from either route', () => {
    let channel!: EventTarget
    vi.stubGlobal('BroadcastChannel', class extends EventTarget {
      constructor() {
        super()
        channel = this
      }
    })
    const received = vi.fn()
    openChannel(received)
    const deliver = (live: unknown) => channel.dispatchEvent(new MessageEvent('message', { data: { type: 'live', live } }))

    deliver(round)
    for (const bad of [null, { ...round, score: 'high' }, { ...round, remainingMs: -1 }, { ...round, pace: { delta: 1 } }, { ...round, target: Number.NaN }]) {
      deliver(bad)
      vi.stubGlobal('localStorage', { getItem: (key: string) => (key === LIVE_KEY ? JSON.stringify(bad) : null) })
      // JSON turns NaN into null, which is a valid "no target".
      if (!Number.isNaN((bad as LiveRound | null)?.target)) expect(readLive()).toBeNull()
    }

    expect(received).toHaveBeenCalledTimes(1)
  })
})
