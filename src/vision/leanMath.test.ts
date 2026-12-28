import { describe, expect, it } from 'vitest'
import {
  EmaSmoother,
  LeanCalibrator,
  LeanStateMachine,
  selectLargestFace,
} from './leanMath'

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
})

describe('EmaSmoother', () => {
  it('mirrors normalized webcam positions and smooths changes', () => {
    const smoother = new EmaSmoother(0.5)

    expect(smoother.update(0.2)).toBeCloseTo(0.8)
    expect(smoother.update(0.8)).toBeCloseTo(0.5)
  })
})

describe('LeanCalibrator and LeanStateMachine', () => {
  it('uses hysteresis to avoid oscillation near the enter boundary', () => {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', 0.5)
    calibrator.recordSample('left', 0.2)
    calibrator.recordSample('right', 0.8)
    const thresholds = calibrator.getThresholds()
    if (!thresholds) throw new Error('Expected calibration thresholds')

    const machine = new LeanStateMachine(thresholds)
    expect(machine.update(thresholds.leftEnter - 0.001)).toBe('LEFT')

    for (const position of [0.34, 0.33, 0.35, 0.34, 0.36]) {
      expect(machine.update(position)).toBe('LEFT')
    }

    expect(machine.update(thresholds.leftExit + 0.001)).toBe('CENTER')
  })

  it('computes symmetric thresholds at the configured 55% enter and 30% exit offsets', () => {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', 0.5)
    calibrator.recordSample('left', 0.2)
    calibrator.recordSample('right', 0.8)

    const thresholds = calibrator.getThresholds()

    expect(thresholds?.center).toBe(0.5)
    expect(thresholds?.left).toBe(0.2)
    expect(thresholds?.right).toBe(0.8)
    expect(thresholds?.leftEnter).toBeCloseTo(0.335)
    expect(thresholds?.leftExit).toBeCloseTo(0.41)
    expect(thresholds?.rightEnter).toBeCloseTo(0.665)
    expect(thresholds?.rightExit).toBeCloseTo(0.59)
  })

  it('computes independent left and right thresholds for asymmetric lean offsets', () => {
    const calibrator = new LeanCalibrator()
    calibrator.recordSample('center', 0.5)
    calibrator.recordSample('left', 0.3)
    calibrator.recordSample('right', 0.85)
    const thresholds = calibrator.getThresholds()

    expect(thresholds?.leftEnter).toBeCloseTo(0.39)
    expect(thresholds?.leftExit).toBeCloseTo(0.44)
    expect(thresholds?.rightEnter).toBeCloseTo(0.6925)
    expect(thresholds?.rightExit).toBeCloseTo(0.605)
  })
})