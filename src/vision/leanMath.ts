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

export const DEFAULT_ALPHA = 0.6
export const ENTER_RATIO = 0.38
export const EXIT_RATIO = 0.2
/** Smallest lean that calibration accepts, as a fraction of frame width. */
export const MIN_SPAN = 0.06
export const DROPOUT_GRACE_MS = 180

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

/** Swaps the lean direction for cameras that deliver an already mirrored feed. */
export function orientStance(stance: LeanState, flipped: boolean): LeanState {
  if (!flipped || stance === 'CENTER') return stance
  return stance === 'LEFT' ? 'RIGHT' : 'LEFT'
}

/** Continuous head position for display: -1 is the calibrated left lean, 1 the calibrated right. */
export function leanAmount(position: number, { center, left, right }: LeanCalibrationThresholds): number {
  const offset = clamp(position) - center
  const span = Math.max(Math.abs((offset < 0 ? left : right) - center), MIN_SPAN)
  return Math.min(1, Math.max(-1, offset / span))
}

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

  constructor(alpha = DEFAULT_ALPHA, mirrored = true) {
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

  /** All three poses were tracked, but a lean was too close to the centre pose to tell apart. */
  get isMovementTooSmall(): boolean {
    if (!this.isComplete) return false

    const center = this.average(this.samples.center)
    // The tolerance keeps a lean of exactly MIN_SPAN from failing on floating point error.
    return [this.samples.left, this.samples.right].some((samples) => Math.abs(this.average(samples) - center) < MIN_SPAN - 1e-9)
  }

  /** `null` when a pose is missing or the player did not move far enough. */
  getThresholds(): LeanCalibrationThresholds | null {
    if (!this.isComplete || this.isMovementTooSmall) return null

    const center = this.average(this.samples.center)
    const left = this.average(this.samples.left)
    const right = this.average(this.samples.right)
    // Magnitudes only, so a pre-mirrored camera still calibrates and can be fixed with Flip L/R.
    const leftDistance = Math.abs(center - left)
    const rightDistance = Math.abs(right - center)

    return {
      center,
      left,
      right,
      leftEnter: center - leftDistance * ENTER_RATIO,
      leftExit: center - leftDistance * EXIT_RATIO,
      rightEnter: center + rightDistance * ENTER_RATIO,
      rightExit: center + rightDistance * EXIT_RATIO,
    }
  }

  reset(): void {
    this.samples.center = []
    this.samples.left = []
    this.samples.right = []
  }

  private get isComplete(): boolean {
    return Object.values(this.samples).every((samples) => samples.length > 0)
  }

  private average(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length
  }
}

export class LeanStateMachine {
  private currentState: LeanState = 'CENTER'
  private thresholds: LeanCalibrationThresholds | null
  private lastSeenAt: number | null = null

  constructor(thresholds: LeanCalibrationThresholds | null = null) {
    this.thresholds = thresholds
  }

  setThresholds(thresholds: LeanCalibrationThresholds | null): void {
    this.thresholds = thresholds
    this.reset()
  }

  /** `position` is `null` when no face was detected in the frame taken at `timestamp` (ms). */
  update(position: number | null, timestamp: number): LeanState {
    if (position === null) {
      if (this.lastSeenAt === null || timestamp - this.lastSeenAt > DROPOUT_GRACE_MS) this.reset()
      return this.currentState
    }

    if (!Number.isFinite(position)) throw new RangeError('position must be finite')
    this.lastSeenAt = timestamp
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
    this.lastSeenAt = null
  }

  get state(): LeanState {
    return this.currentState
  }
}