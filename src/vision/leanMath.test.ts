import { describe, expect, it } from 'vitest'
import {
  DROPOUT_GRACE_MS,
  EmaSmoother,
  LeanCalibrator,
  LeanStateMachine,
  MIN_SPAN,
  orientStance,
  selectLargestFace,
} from './leanMath'

function calibrate(center: number, left: number, right: number) {
  const calibrator = new LeanCalibrator()
  calibrator.recordSample('center', center)
  calibrator.recordSample('left', left)
  calibrator.recordSample('right', right)
  const thresholds = calibrator.getThresholds()
  if (!thresholds) throw new Error('Expected calibration thresholds')
  return thresholds
}

describe('selectLargestFace', () => {
  it('returns null when no faces are detected', () => {
    expect(selectLargestFace([])).toBeNull()
  })

  it('returns the only detected face', () => {
    expect(selectLargestFace([{ boundingBox: { width: 0.4, height: 0.6 } }])).toBe(0)
  })

  it('selects the face with the largest bounding area', () => {
    const faces = [
      [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.5 }],
      [{ x: 0.2, y: 0.2 }, { x: 0.9, y: 0.9 }],
      [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.8 }],
    ]

    expect(selectLargestFace(faces)).toBe(1)
  })

  it('compares FaceDetector pixel bounding boxes', () => {
    const detections = [
      { boundingBox: { originX: 10, originY: 10, width: 60, height: 60, angle: 0 } },
      { boundingBox: { originX: 200, originY: 80, width: 140, height: 140, angle: 0 } },
    ]

    expect(selectLargestFace(detections)).toBe(1)
  })
})

describe('EmaSmoother', () => {
  it('mirrors normalized webcam positions and smooths changes', () => {
    const smoother = new EmaSmoother(0.5)

    expect(smoother.update(0.2)).toBeCloseTo(0.8)
    expect(smoother.update(0.8)).toBeCloseTo(0.5)
  })

  it('follows 60% of a change per frame by default', () => {
    const smoother = new EmaSmoother()

    smoother.update(0.5)
    expect(smoother.update(0.3)).toBeCloseTo(0.62)
  })
})

describe('direction mapping', () => {
  // In a raw (unmirrored) webcam frame the player's physical left is at the higher x.
  it.each([
    { rawX: 0.65, expected: 'LEFT' },
    { rawX: 0.35, expected: 'RIGHT' },
  ] as const)('maps raw face x $rawX to $expected', ({ rawX, expected }) => {
    const machine = new LeanStateMachine(calibrate(0.5, 0.35, 0.65))

    expect(machine.update(new EmaSmoother().update(rawX), 0)).toBe(expected)
  })

  it('swaps only the lean directions when flipped', () => {
    expect(orientStance('LEFT', true)).toBe('RIGHT')
    expect(orientStance('RIGHT', true)).toBe('LEFT')
    expect(orientStance('CENTER', true)).toBe('CENTER')
    expect(orientStance('LEFT', false)).toBe('LEFT')
  })

  it('keeps the lean magnitudes when calibrating a pre-mirrored feed', () => {
    const thresholds = calibrate(0.5, 0.7, 0.3)

    expect(thresholds.leftEnter).toBeCloseTo(0.424)
    expect(thresholds.rightEnter).toBeCloseTo(0.576)
  })
})

describe('dropout grace hold', () => {
  const leaning = () => {
    const machine = new LeanStateMachine(calibrate(0.5, 0.3, 0.7))
    machine.update(0.3, 1000)
    return machine
  }

  it('holds the last stance for up to 180ms without a face', () => {
    const machine = leaning()

    expect(DROPOUT_GRACE_MS).toBe(180)
    expect(machine.update(null, 1033)).toBe('LEFT')
    expect(machine.update(null, 1180)).toBe('LEFT')
    expect(machine.update(null, 1181)).toBe('CENTER')
    expect(machine.update(null, 1200)).toBe('CENTER')
  })

  it('restarts the grace window whenever the face is seen again', () => {
    const machine = leaning()

    machine.update(null, 1150)
    expect(machine.update(0.3, 1170)).toBe('LEFT')
    expect(machine.update(null, 1340)).toBe('LEFT')
  })

  it('does not carry a stance across a reset', () => {
    const machine = leaning()
    machine.reset()

    expect(machine.update(null, 1010)).toBe('CENTER')
  })
})

describe('LeanCalibrator and LeanStateMachine', () => {
  it('uses hysteresis to avoid oscillation near the enter boundary', () => {
    const thresholds = calibrate(0.5, 0.2, 0.8)
    const machine = new LeanStateMachine(thresholds)
    expect(machine.update(thresholds.leftEnter - 0.001, 0)).toBe('LEFT')

    for (const position of [0.39, 0.38, 0.4, 0.39, 0.43]) {
      expect(machine.update(position, 0)).toBe('LEFT')
    }

    expect(machine.update(thresholds.leftExit + 0.001, 0)).toBe('CENTER')
  })

  it('computes symmetric thresholds at the configured 38% enter and 20% exit offsets', () => {
    const thresholds = calibrate(0.5, 0.2, 0.8)

    expect(thresholds.center).toBe(0.5)
    expect(thresholds.left).toBe(0.2)
    expect(thresholds.right).toBe(0.8)
    expect(thresholds.leftEnter).toBeCloseTo(0.386)
    expect(thresholds.leftExit).toBeCloseTo(0.44)
    expect(thresholds.rightEnter).toBeCloseTo(0.614)
    expect(thresholds.rightExit).toBeCloseTo(0.56)
  })

  it('computes independent left and right thresholds for asymmetric lean offsets', () => {
    const thresholds = calibrate(0.5, 0.3, 0.85)

    expect(thresholds.leftEnter).toBeCloseTo(0.424)
    expect(thresholds.leftExit).toBeCloseTo(0.46)
    expect(thresholds.rightEnter).toBeCloseTo(0.633)
    expect(thresholds.rightExit).toBeCloseTo(0.57)
  })

  function sampled(center: number, left: number, right: number): LeanCalibrator {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', center)
    calibrator.recordSample('left', left)
    calibrator.recordSample('right', right)
    return calibrator
  }

  it.each([
    ['never moved', 0.5, 0.5, 0.5],
    ['barely swayed', 0.5, 0.49, 0.51],
    ['only leaned left', 0.5, 0.3, 0.52],
    ['only leaned right', 0.5, 0.48, 0.7],
  ])('rejects a player who %s', (_, center, left, right) => {
    const calibrator = sampled(center, left, right)

    expect(calibrator.getThresholds()).toBeNull()
    expect(calibrator.isMovementTooSmall).toBe(true)
  })

  it('accepts a lean of exactly the minimum span on each side', () => {
    const calibrator = sampled(0.5, 0.5 - MIN_SPAN, 0.5 + MIN_SPAN)

    expect(MIN_SPAN).toBe(0.06)
    expect(calibrator.getThresholds()).not.toBeNull()
    expect(calibrator.isMovementTooSmall).toBe(false)
  })

  it('does not blame movement when a pose was never tracked', () => {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', 0.5)

    expect(calibrator.getThresholds()).toBeNull()
    expect(calibrator.isMovementTooSmall).toBe(false)
  })
})