import { describe, expect, it } from 'vitest'
import { LEAN_START_HOLD_MS, LeanToStart, type LeanToStartStatus } from './attract'

/** Feeds 30 fps frames from `from` to `to` (ms) and returns the last status. */
function feed(detector: LeanToStart, position: (time: number) => number | null, from: number, to: number): LeanToStartStatus {
  let status = detector.update(position(from), from)
  for (let time = from + 33; time <= to; time += 33) status = detector.update(position(time), time)
  return status
}

function rested(): LeanToStart {
  const detector = new LeanToStart()
  feed(detector, () => 0.5, 0, 700)
  return detector
}

describe('LeanToStart', () => {
  it.each([
    { position: 0.35, direction: 'LEFT' },
    { position: 0.65, direction: 'RIGHT' },
  ] as const)('completes after holding a $direction lean for 0.8s', ({ position, direction }) => {
    const detector = rested()

    expect(feed(detector, () => position, 1000, 1000 + LEAN_START_HOLD_MS - 40).progress).toBeLessThan(1)
    expect(detector.update(position, 1000 + LEAN_START_HOLD_MS)).toEqual({ direction, progress: 1 })
  })

  it('measures the lean from where the player stands, not the frame center', () => {
    const detector = new LeanToStart()

    expect(feed(detector, () => 0.75, 0, 3000).progress).toBe(0)
  })

  it('restarts when the player returns to the middle', () => {
    const detector = rested()
    feed(detector, () => 0.35, 1000, 1500)
    detector.update(0.5, 1533)

    expect(feed(detector, () => 0.35, 1566, 2000).progress).toBeLessThan(1)
  })

  it('ignores someone walking across the frame', () => {
    const detector = rested()
    let best = 0
    for (let time = 1000; time <= 3000; time += 33) {
      best = Math.max(best, detector.update(0.5 + (time - 1000) * 0.0002, time).progress)
    }

    expect(best).toBeLessThan(1)
  })

  it('keeps the hold through a short dropout but forgets a player who left', () => {
    const detector = rested()
    feed(detector, () => 0.35, 1000, 1400)
    detector.update(null, 1433)
    expect(detector.update(0.35, 1850).progress).toBe(1)

    detector.update(null, 3000)
    expect(feed(detector, () => 0.35, 3033, 5000).progress).toBe(0)
  })
})
