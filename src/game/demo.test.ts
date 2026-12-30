import { describe, expect, it } from 'vitest'
import { AttractDemo } from './demo'

describe('self-playing attract demo', () => {
  it('leans both lanes, tags hostiles, ignores a decoy, and resets deterministically', () => {
    const demo = new AttractDemo()
    demo.reset(1000)
    const events = demo.tick(5000)
    expect(events.filter(({ type }) => type === 'TAG')).toHaveLength(2)
    expect(events.some(({ type }) => type === 'DECOY_BONUS')).toBe(true)
    expect(demo.engine.getMetrics()).toMatchObject({ hits: 2, decoysTriggered: 0, score: 410 })

    demo.tick(8000)
    expect(demo.engine.getMetrics()).toMatchObject({ hits: 0, score: 0 })
    expect(demo.stance).toBe('CENTER')
  })
})