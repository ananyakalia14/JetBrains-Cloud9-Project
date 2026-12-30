import { afterEach, describe, expect, it, vi } from 'vitest'
import { leanAmount, LeanCalibrator } from '../vision/leanMath'
import { GameAudio } from './audio'
import {
  AlertSlot,
  cameraPose,
  coverPlacement,
  exposureHeat,
  HIT_STOP_MS,
  HitStop,
  laneDim,
  MAX_ROLL_DEGREES,
  placePopup,
  pulseBeat,
  stepSpring,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  worldToScreen,
} from './effects'
import { GameEngine, ROUND_DURATION_MS } from './gameEngine'
import { GameRenderer } from './renderer'

describe('lean camera', () => {
  it('rolls at most 1.8 degrees, opposite ways for each side, and is level in cover', () => {
    const degrees = (offset: number): number => (cameraPose(offset).roll * 180) / Math.PI

    expect(MAX_ROLL_DEGREES).toBe(1.8)
    expect(degrees(-1)).toBeCloseTo(MAX_ROLL_DEGREES)
    expect(degrees(1)).toBeCloseTo(-MAX_ROLL_DEGREES)
    expect(degrees(4)).toBeCloseTo(-MAX_ROLL_DEGREES)
    expect(worldToScreen({ x: 100, y: 80 }, cameraPose(0))).toEqual({ x: 100, y: 80 })
  })

  it('keeps clicks on the drone where it is drawn while the view is rolled', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 })
    const gradient = { addColorStop: () => undefined }
    const context = new Proxy({} as Record<string | symbol, unknown>, {
      get: (values, key) => values[key] ?? (() => gradient),
      set: (values, key, value) => {
        values[key] = value
        return true
      },
    })
    const canvas = { getContext: () => context, clientWidth: VIEW_WIDTH, clientHeight: VIEW_HEIGHT, width: 0, height: 0 }
    const renderer = new GameRenderer(canvas as unknown as HTMLCanvasElement)
    const engine = new GameEngine({ autoSpawn: false })
    engine.startRound(0)
    engine.setStance('LEFT', 0)
    const target = engine.spawn('HOSTILE', 'LEFT', 0)!
    // Lets the camera settle fully into the left peek.
    for (let now = 100; now <= 1000; now += 100) renderer.draw({ now, engine, stance: 'LEFT', video: null, pointer: null })

    // Drawn position: lane, slot, parallax shift, then the camera roll.
    const world = { x: 200 - 20 + 90, y: 190 + Math.sin(1000 / 260 + target.id) * 5 }
    const drawn = worldToScreen(world, cameraPose(-1))
    expect(Math.hypot(drawn.x - world.x, drawn.y - world.y)).toBeGreaterThan(5)
    expect(renderer.targetAt(drawn.x, drawn.y, engine.targets, 1000)).toBe(target.id)
    expect(renderer.targetAt(drawn.x + 60, drawn.y, engine.targets, 1000)).toBeNull()
    vi.unstubAllGlobals()
  })

  it('widens the cover at centre and slides it fully over the opposite lane on a lean', () => {
    const leaning = coverPlacement(-1)
    expect(coverPlacement(0).x).toBe(VIEW_WIDTH / 2)
    expect(coverPlacement(0).halfWidth).toBeGreaterThan(leaning.halfWidth)
    expect(coverPlacement(1).x).toBe(VIEW_WIDTH - leaning.x)

    // Right-lane drones sit at x 790-910 during a left lean, and the cover reaches the edge of the screen.
    expect(leaning.x - leaning.halfWidth).toBeLessThan(790 - 60)
    const edge = worldToScreen({ x: leaning.x + leaning.halfWidth, y: VIEW_HEIGHT / 2 }, cameraPose(-1))
    expect(edge.x).toBeGreaterThanOrEqual(VIEW_WIDTH)
  })

  it('springs the cover across quickly, at the same rate for any frame length', () => {
    let smooth = { position: 0, velocity: 0 }
    let peak = 0
    for (let time = 0; time < 400; time += 5) {
      smooth = stepSpring(smooth, 1, 5)
      peak = Math.max(peak, smooth.position)
    }
    const choppy = stepSpring(stepSpring({ position: 0, velocity: 0 }, 1, 300), 1, 100)

    expect(smooth.position).toBeCloseTo(1, 2)
    expect(choppy.position).toBeCloseTo(smooth.position, 6)
    expect(choppy.velocity).toBeCloseTo(smooth.velocity, 6)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThan(1.05)
  })

  it('dims both lanes 50% in cover, clears the peeked lane and darkens the other', () => {
    expect(laneDim('LEFT', 0)).toBeCloseTo(0.5)
    expect(laneDim('RIGHT', 0)).toBeCloseTo(0.5)
    expect(laneDim('LEFT', -1)).toBeCloseTo(0)
    expect(laneDim('RIGHT', -1)).toBeCloseTo(0.8)
    expect(laneDim('RIGHT', 1)).toBeCloseTo(0)
    expect(laneDim('LEFT', -0.5)).toBeCloseTo(0.25)
  })

  it('reports a continuous head position scaled to each calibrated side', () => {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', 0.5)
    calibrator.recordSample('left', 0.3)
    calibrator.recordSample('right', 0.6)
    const thresholds = calibrator.getThresholds()!

    expect(leanAmount(0.5, thresholds)).toBeCloseTo(0)
    expect(leanAmount(0.4, thresholds)).toBeCloseTo(-0.5)
    expect(leanAmount(0.55, thresholds)).toBeCloseTo(0.5)
    expect(leanAmount(0.95, thresholds)).toBe(1)
  })
})

describe('callouts', () => {
  const alert = (label: string, priority: number, until: number) => ({ label, color: '#fff', priority, until })

  it('shows one alert at a time and keeps a streak from replacing a phase or a hit', () => {
    const slot = new AlertSlot()
    slot.push(alert('CLUTCH TIME', 2, 1900), 0)
    slot.push(alert('STREAK ×5', 1, 1100), 100)
    expect(slot.current(200)?.label).toBe('CLUTCH TIME')

    slot.push(alert('CAUGHT! -100', 2, 1300), 300)
    expect(slot.current(400)?.label).toBe('CAUGHT! -100')
    expect(slot.current(1300)).toBeNull()

    slot.push(alert('STREAK ×6', 1, 2500), 1400)
    expect(slot.current(1500)?.label).toBe('STREAK ×6')
  })

  it('stacks nearby score popups without overlap and ignores distant or finished ones', () => {
    const live: { x: number; y: number; createdAt: number }[] = []
    for (let index = 0; index < 5; index += 1) live.push({ x: 200 + index * 10, y: placePopup(live, 200 + index * 10, 190, index * 60), createdAt: index * 60 })

    const rows = live.map(({ y, createdAt }) => y - ((240 - createdAt) / 900) * 45).sort((a, b) => a - b)
    for (let index = 1; index < rows.length; index += 1) expect(rows[index] - rows[index - 1]).toBeGreaterThanOrEqual(28 - 1e-9)
    expect(placePopup(live, 760, 190, 240)).toBe(190)
    expect(placePopup(live, 200, 190, 5000)).toBe(190)
  })
})

describe('hit-stop and exposure', () => {
  it('freezes the picture for 30ms after the impact frame', () => {
    expect(HIT_STOP_MS).toBe(30)
    const hitStop = new HitStop()
    hitStop.trigger()

    expect(hitStop.holds(1000)).toBe(false)
    expect(hitStop.holds(1016)).toBe(true)
    expect(hitStop.holds(1000 + HIT_STOP_MS)).toBe(false)
  })

  it('leaves the round clock running through the freeze', () => {
    const engine = new GameEngine({ autoSpawn: false })
    engine.startRound(0)
    const hitStop = new HitStop()
    hitStop.trigger()
    hitStop.holds(100)
    engine.update(120)

    expect(hitStop.holds(120)).toBe(true)
    expect(engine.timeRemainingMs).toBe(ROUND_DURATION_MS - 120)
  })

  it('warns only after 1.8s out of cover and escalates to the maximum', () => {
    expect(exposureHeat(1800)).toBeNull()
    expect(exposureHeat(1801)).toBeCloseTo(0, 2)
    expect(exposureHeat(2900)).toBeCloseTo(0.5)
    expect(exposureHeat(20_000)).toBe(1)
  })
})

describe('adaptive pulse', () => {
  it('stays calm early, adds the hi-hat for the last 15s and builds into the final 5s', () => {
    expect(pulseBeat(45_000)).toEqual(pulseBeat(20_000))
    expect(pulseBeat(20_000)).toMatchObject({ intervalMs: 1000, hat: false, tension: 0 })
    expect(pulseBeat(15_000)).toMatchObject({ hat: true, tension: 0 })
    expect(pulseBeat(2500).tension).toBeCloseTo(0.5)
    expect(pulseBeat(1000).intervalMs).toBeLessThan(pulseBeat(4000).intervalMs)
    expect(pulseBeat(1000).level).toBeGreaterThan(pulseBeat(4000).level)
  })
})

describe('spatial audio', () => {
  afterEach(() => vi.unstubAllGlobals())

  function fakeAudio() {
    const pans: number[] = []
    const oscillators: Array<{ stop: ReturnType<typeof vi.fn> }> = []
    const sweeps: Array<{ from: number; to: number }> = []
    const pitch = () => {
      let from = 0
      return {
        setValueAtTime: (value: number) => {
          from = value
        },
        exponentialRampToValueAtTime: (to: number) => {
          sweeps.push({ from, to })
        },
      }
    }
    const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() })
    const node = () => ({ connect: vi.fn((next: unknown) => next), disconnect: vi.fn() })
    class FakeAudioContext {
      readonly state = 'running'
      readonly destination = {}
      currentTime = 0
      readonly sampleRate = 8
      createGain = () => ({ ...node(), gain: param() })
      createBiquadFilter = () => ({ ...node(), type: '', frequency: param() })
      createBuffer = () => ({ getChannelData: () => new Float32Array(8) })
      createBufferSource = () => ({ ...node(), buffer: null, start: vi.fn(), stop: vi.fn() })
      createStereoPanner = () => {
        const pan = {
          set value(amount: number) {
            pans.push(amount)
          },
        }
        return { ...node(), pan }
      }
      createOscillator = () => {
        const oscillator = { ...node(), type: '', frequency: pitch(), start: vi.fn(), stop: vi.fn() }
        oscillators.push(oscillator)
        return oscillator
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const audio = new GameAudio()
    audio.unlock()
    return { audio, pans, oscillators, sweeps }
  }

  it('puts spawn, charge, tag, armour-crack and decoy sounds in the ear of their lane', () => {
    const { audio, pans } = fakeAudio()

    for (const [lane, side] of [['LEFT', -1], ['RIGHT', 1]] as const) {
      pans.length = 0
      audio.spawn(lane)
      audio.charge(1, lane, 1400)
      audio.tag(1, lane)
      audio.shieldCrack(lane)
      audio.decoy(lane)
      expect(pans.length).toBeGreaterThanOrEqual(10)
      expect(pans.every((pan) => Math.sign(pan) === side)).toBe(true)
    }
  })

  it('cuts a charge off as soon as its drone is gone', () => {
    const { audio, oscillators } = fakeAudio()
    audio.charge(7, 'LEFT', 1400)
    const scheduled = oscillators.map(({ stop }) => stop.mock.calls.length)

    audio.stopCharge(7)
    audio.stopCharge(7)

    expect(oscillators.map(({ stop }, index) => stop.mock.calls.length - scheduled[index])).toEqual([1, 1])
  })

  it('never schedules a tone that climbs in pitch, so nothing in a round sounds like a siren', () => {
    const { audio, sweeps } = fakeAudio()
    for (const lane of ['LEFT', 'RIGHT'] as const) {
      audio.spawn(lane)
      audio.charge(1, lane, 1400)
      audio.tag(5, lane)
      audio.shieldCrack(lane)
      audio.decoy(lane)
    }
    audio.damage()
    for (const remaining of [30_000, 10_000, 4000, 500]) {
      audio.stopPulse()
      audio.pulse(remaining)
    }

    expect(sweeps.length).toBeGreaterThan(10)
    expect(sweeps.every(({ from, to }) => to <= from)).toBe(true)
  })

  it('queues one beat at a time and goes silent when the pulse is toggled off', () => {
    const { audio, oscillators } = fakeAudio()
    audio.pulse(30_000)
    audio.pulse(29_990)
    expect(oscillators).toHaveLength(2)

    expect(audio.togglePulse()).toBe(false)
    audio.pulse(29_000)
    expect(oscillators).toHaveLength(2)
  })
})
