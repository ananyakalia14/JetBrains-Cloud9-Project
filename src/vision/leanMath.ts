export type LeanState = 'LEFT' | 'CENTER' | 'RIGHT'
export type CalibrationStep = 'center' | 'left' | 'right'

export interface NormalizedPoint {
  readonly x: number
  readonly y: number
}

export interface FaceBounds {
  readonly width: number
  readonly height: number
}

export type DetectedFace =
  | readonly NormalizedPoint[]
  | {
      readonly boundingBox?: FaceBounds
      readonly width?: number
      readonly height?: number
      readonly landmarks?: readonly NormalizedPoint[]
      readonly faceLandmarks?: readonly NormalizedPoint[]
    }

export interface LeanCalibrationThresholds {
  readonly center: number
  readonly left: number
  readonly right: number
  readonly leftEnter: number
  readonly leftExit: number
  readonly rightEnter: number
  readonly rightExit: number
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

function areaFromLandmarks(landmarks: readonly NormalizedPoint[]): number {
  const points = landmarks.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
  if (points.length === 0) return 0

  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
}

function isLandmarkList(face: DetectedFace): face is readonly NormalizedPoint[] {
  return Array.isArray(face)
}

function faceArea(face: DetectedFace): number {
  if (isLandmarkList(face)) return areaFromLandmarks(face)

  if (face.boundingBox) return face.boundingBox.width * face.boundingBox.height
  if (face.width !== undefined && face.height !== undefined) return face.width * face.height
  return areaFromLandmarks(face.landmarks ?? face.faceLandmarks ?? [])
}

export function selectLargestFace(faces: readonly DetectedFace[]): number | null {
  let largestIndex: number | null = null
  let largestArea = -1

  faces.forEach((face, index) => {
    const area = faceArea(face)
    if (Number.isFinite(area) && area > largestArea) {
      largestArea = area
      largestIndex = index
    }
  })

  return largestIndex
}

export class EmaSmoother {
  private smoothedValue: number | null = null
  private readonly alpha: number
  private readonly mirrored: boolean

  constructor(alpha = 0.35, mirrored = true) {
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
      throw new RangeError('alpha must be greater than 0 and at most 1')
    }

    this.alpha = alpha
    this.mirrored = mirrored
  }

  update(position: number): number {
    if (!Number.isFinite(position)) throw new RangeError('position must be finite')

    const sample = this.mirrored ? 1 - clamp(position) : clamp(position)
    this.smoothedValue = this.smoothedValue === null
      ? sample
      : this.alpha * sample + (1 - this.alpha) * this.smoothedValue

    return this.smoothedValue
  }

  reset(): void {
    this.smoothedValue = null
  }

  get value(): number | null {
    return this.smoothedValue
  }
}

export class LeanCalibrator {
  private readonly samples: Record<CalibrationStep, number[]> = {
    center: [],
    left: [],
    right: [],
  }

  recordSample(step: CalibrationStep, position: number): void {
    if (!Number.isFinite(position)) throw new RangeError('position must be finite')
    this.samples[step].push(clamp(position))
  }

  getThresholds(): LeanCalibrationThresholds | null {
    if (Object.values(this.samples).some((samples) => samples.length === 0)) return null

    const center = this.average(this.samples.center)
    const left = this.average(this.samples.left)
    const right = this.average(this.samples.right)
    const leftDistance = center - left
    const rightDistance = right - center

    if (leftDistance < 0.025 || rightDistance < 0.025) {
      throw new Error('Lean positions must be at least 0.025 apart from center')
    }

    return {
      center,
      left,
      right,
      leftEnter: center - leftDistance * 0.55,
      leftExit: center - leftDistance * 0.3,
      rightEnter: center + rightDistance * 0.55,
      rightExit: center + rightDistance * 0.3,
    }
  }

  reset(): void {
    this.samples.center = []
    this.samples.left = []
    this.samples.right = []
  }

  private average(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length
  }
}

export class LeanStateMachine {
  private currentState: LeanState = 'CENTER'
  private thresholds: LeanCalibrationThresholds | null

  constructor(thresholds: LeanCalibrationThresholds | null = null) {
    this.thresholds = thresholds
  }

  setThresholds(thresholds: LeanCalibrationThresholds | null): void {
    this.thresholds = thresholds
    this.currentState = 'CENTER'
  }

  update(position: number): LeanState {
    if (!Number.isFinite(position)) throw new RangeError('position must be finite')
    if (!this.thresholds) return this.currentState

    const value = clamp(position)
    const thresholds = this.thresholds

    if (this.currentState === 'LEFT') {
      if (value >= thresholds.leftExit) {
        this.currentState = value >= thresholds.rightEnter ? 'RIGHT' : 'CENTER'
      }
    } else if (this.currentState === 'RIGHT') {
      if (value <= thresholds.rightExit) {
        this.currentState = value <= thresholds.leftEnter ? 'LEFT' : 'CENTER'
      }
    } else if (value <= thresholds.leftEnter) {
      this.currentState = 'LEFT'
    } else if (value >= thresholds.rightEnter) {
      this.currentState = 'RIGHT'
    }

    return this.currentState
  }

  reset(): void {
    this.currentState = 'CENTER'
  }

  get state(): LeanState {
    return this.currentState
  }
}