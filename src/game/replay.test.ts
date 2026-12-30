import { describe, expect, it } from 'vitest'
import { ReplayRecorder, replayTime, selectHighlight, type ReplayFrame } from './replay'

function frame(tMs: number, clickEvents: ReplayFrame['clickEvents'] = []): ReplayFrame {
  return { tMs, leanPos: 0, stance: 'CENTER', activeTargets: [], clickEvents, score: 0 }
}

describe('privacy-safe telemetry replay', () => {
  it('selects the densest five-second tag and jiggle window', () => {
    const frames = [
      frame(0, [{ tMs: 500, type: 'TAG', x: 0.2, y: 0.4 }]),
      frame(5000),
      frame(6000, [
        { tMs: 6100, type: 'TAG', x: 0.7, y: 0.4 },
        { tMs: 6200, type: 'JIGGLE', x: 0.5, y: 0.8 },
      ]),
      frame(10_000),
    ]
    expect(selectHighlight(frames).map(({ tMs }) => tMs)).toEqual([5000, 6000, 10_000])
  })

  it('falls back to the final five seconds and plays at 0.8×', () => {
    expect(selectHighlight([frame(0), frame(2500), frame(5000), frame(7500)]).map(({ tMs }) => tMs)).toEqual([2500, 5000, 7500])
    expect(replayTime(6250)).toBe(0)
  })

  it('records only bounded numeric gameplay telemetry and clears it on reset', () => {
    const recorder = new ReplayRecorder()
    recorder.start(1000)
    recorder.addEvent('TAG', 1250, 0.75, 0.25)
    const clip = recorder.finish({
      now: 1500,
      leanPos: 1.4,
      stance: 'RIGHT',
      activeTargets: [{ id: 2, lane: 'LEFT', kind: 'HOSTILE', slot: 1, charge: 1.2 }],
      score: 155,
    })
    expect(clip[0]).toMatchObject({ tMs: 500, leanPos: 1, score: 155 })
    expect(clip[0].clickEvents[0]).toMatchObject({ type: 'TAG', x: 0.75, y: 0.25 })
    expect(clip[0].activeTargets[0].charge).toBe(1)
    expect(JSON.stringify(clip)).not.toMatch(/video|image|data:/i)
    recorder.reset()
    expect(recorder.finish({ now: 2000, leanPos: 0, stance: 'CENTER', activeTargets: [], score: 0 })).toEqual([])
  })

  it('discards full-round telemetry after selecting the highlight across repeated rounds', () => {
    const recorder = new ReplayRecorder()
    for (let round = 0; round < 50; round += 1) {
      const start = round * 50_000
      recorder.start(start)
      recorder.sample({ now: start, leanPos: 0, stance: 'CENTER', activeTargets: [], score: 0 })
      recorder.sample({ now: start + 45_000, leanPos: 0, stance: 'CENTER', activeTargets: [], score: round })
      const highlight = recorder.finish({ now: start + 45_000, leanPos: 0, stance: 'CENTER', activeTargets: [], score: round })
      expect(highlight.at(-1)?.score).toBe(round)
      recorder.reset()
    }
  })
})