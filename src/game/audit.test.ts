import { afterEach, describe, expect, it, vi } from 'vitest'
import html from '../../index.html?raw'
import { GameAudio } from './audio'
import { HeldLeanKeys } from './input'
import { canvasBackingSize, clientPointToView } from './renderer'
import { InactivityCountdown, ResultActionGate, TYPING_HOLD_MS } from './results'
import { canOpenStaffPanel } from './staffPanel'

describe('booth input and state boundaries', () => {
  it('clears held lean keys so a previous player cannot carry a lean into the next round', () => {
    const keys = new HeldLeanKeys()
    expect(keys.press('a')).toBe(true)
    expect(keys.stance).toBe('LEFT')
    keys.clear()
    expect(keys.stance).toBeNull()
    expect(keys.press('arrowright')).toBe(true)
    expect(keys.stance).toBe('RIGHT')
  })

  it('ignores a rapid duplicate result submission and permits Play Again after the guard', () => {
    const gate = new ResultActionGate()
    expect(gate.next(1000, true)).toBe('SAVE')
    expect(gate.next(1001, true)).toBe('WAIT')
    expect(gate.next(1700, true)).toBe('RESTART')
    gate.reset()
    expect(gate.next(2000, true)).toBe('SAVE')
  })

  it('keeps the result screen alive when initials arrive at the countdown deadline', () => {
    const countdown = new InactivityCountdown()
    countdown.restart(1000)
    expect(countdown.tick(16_000)).toBe(0)
    countdown.typing(16_000)
    expect(countdown.tick(16_000 + TYPING_HOLD_MS)).toBe(TYPING_HOLD_MS)
    expect(countdown.tick(17_000 + TYPING_HOLD_MS)).toBe(TYPING_HOLD_MS - 1000)
  })

  it('does not open staff controls during calibration or an active round', () => {
    expect(canOpenStaffPanel('IDLE')).toBe(true)
    expect(canOpenStaffPanel('RESULTS')).toBe(true)
    expect(canOpenStaffPanel('CALIBRATING')).toBe(false)
    expect(canOpenStaffPanel('PLAYING')).toBe(false)
  })
})

describe('canvas scaling', () => {
  it('uses the actual CSS width and height at fractional HiDPI scales', () => {
    expect(canvasBackingSize(801.5, 449.25, 1.5)).toEqual({ width: 1202, height: 674 })
    expect(canvasBackingSize(100, 50, Number.NaN)).toEqual({ width: 100, height: 50 })
  })

  it('maps pointer coordinates independently on each axis and handles hidden canvas bounds', () => {
    expect(clientPointToView(510, 320, { left: 30, top: 50, width: 960, height: 540 })).toEqual({ x: 480, y: 270 })
    expect(clientPointToView(30, 50, { left: 30, top: 50, width: 0, height: 0 })).toEqual({ x: 0, y: 0 })
  })
})

describe('audio lifecycle and CSP', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('closes the procedural audio context during page teardown', () => {
    const close = vi.fn().mockResolvedValue(undefined)
    const sources: Array<{
      onended: (() => void) | null
      disconnect: ReturnType<typeof vi.fn>
      start: ReturnType<typeof vi.fn>
      stop: ReturnType<typeof vi.fn>
    }> = []
    class FakeAudioContext {
      readonly state = 'running'
      readonly currentTime = 0
      readonly destination = {}
      readonly close = close
      createGain() {
        return {
          gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn().mockReturnThis(),
          disconnect: vi.fn(),
        }
      }
      createOscillator() {
        const source = {
          onended: null as (() => void) | null,
          disconnect: vi.fn(),
          type: 'sine',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn().mockReturnThis(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        sources.push(source)
        return source
      }
      createStereoPanner() {
        return { pan: { value: 0 }, connect: vi.fn().mockReturnThis(), disconnect: vi.fn() }
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)

    const audio = new GameAudio()
    audio.unlock()
    audio.tag(1)
    sources[0].onended?.()
    expect(sources[0].disconnect).toHaveBeenCalledOnce()

    audio.charge(42, 'LEFT', 1400)
    const [firstTick, secondTick] = sources.slice(-2)
    expect(firstTick.start.mock.calls[0][0]).toBeCloseTo(1.1)
    expect(secondTick.start.mock.calls[0][0]).toBeCloseTo(1.23)
    expect(firstTick.stop.mock.calls[0][0]).toBeCloseTo(1.165)
    expect(secondTick.stop.mock.calls[0][0]).toBeCloseTo(1.3)
    audio.stopCharge(42)
    expect(firstTick.stop).toHaveBeenCalledTimes(2)
    expect(secondTick.stop).toHaveBeenCalledTimes(2)

    audio.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it('restricts all network-capable resource types to local sources while allowing local WASM and CSV blobs', () => {
    const policy = html.match(/http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/)?.[1]

    expect(policy).toContain("default-src 'self'")
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(policy).toContain("connect-src 'self' data: blob:")
    expect(policy).toContain('worker-src \'self\' blob:')
    expect(policy).not.toContain('https:')
    expect(policy).not.toContain('http:')
  })
})