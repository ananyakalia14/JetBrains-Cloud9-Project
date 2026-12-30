import { ENTER_RATIO, type LeanState } from '../vision/leanMath'
import { VIEW_WIDTH, type Point } from './effects'

/** Dust, cover details, and the stand-ins used when a studio image is missing. */
const CYAN = '#00aeef'
const AMBER = '#ffb238'
/** Dust wraps past the view so camera roll and shake never expose an edge. */
const OVERSCAN = 80
export const COVER_TOP = 30
export const COVER_HEIGHT = 531
/** Where the light strips sit on the cover image, as fractions of its painted size. */
const STRIP_X = 0.396
const STRIP_TOP = 0.248
const STRIP_BOTTOM = 0.768
const GAUGE_RADIUS = 300
const GAUGE_CENTER_Y = 217
const GAUGE_HALF_ANGLE = (22 * Math.PI) / 180

/** Fixed seed, so wear and dust look the same every round. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

const random = seeded(9157)

const MOTES = Array.from({ length: 48 }, () => ({
  x: random() * VIEW_WIDTH,
  y: 40 + random() * 440,
  depth: 0.25 + random() * 1.35,
  drift: 4 + random() * 10,
  phase: random() * Math.PI * 2,
}))

export interface CoverState {
  readonly now: number
  readonly halfWidth: number
  readonly stance: LeanState
  /** Head position on the gauge, -1..1. */
  readonly lean: number
  readonly safe: boolean
  /** From `exposureHeat`. */
  readonly heat: number | null
}

function fillShape(context: CanvasRenderingContext2D, fill: string | CanvasGradient, points: readonly Point[]): void {
  context.fillStyle = fill
  context.beginPath()
  for (const { x, y } of points) context.lineTo(x, y)
  context.closePath()
  context.fill()
}

const BACKDROP_WIDTH = 1600
const BACKDROP_HEIGHT = 900
const ROOM_HALF_WIDTH = 1900
const ROOM_CEILING = -700
const ROOM_FLOOR = 560
const ROOM_DEPTH = 3.2

/** One-point perspective: `z` 1 is at the camera and `ROOM_DEPTH` is the back wall. */
function project(x: number, y: number, z: number): Point {
  return { x: BACKDROP_WIDTH / 2 + x / z, y: 400 + y / z }
}

/** An unlit-to-lit indoor range, painted once and then drawn like the studio backdrop. */
export function createBackdrop(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const surface = document.createElement('canvas')
  surface.width = BACKDROP_WIDTH
  surface.height = BACKDROP_HEIGHT
  const context = surface.getContext('2d')
  if (!context) return null

  const noise = seeded(4211)
  const topLeft = project(-ROOM_HALF_WIDTH, ROOM_CEILING, ROOM_DEPTH)
  const bottomRight = project(ROOM_HALF_WIDTH, ROOM_FLOOR, ROOM_DEPTH)
  const wallWidth = bottomRight.x - topLeft.x
  const wallHeight = bottomRight.y - topLeft.y

  context.fillStyle = '#07090d'
  context.fillRect(0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT)

  const floor = context.createLinearGradient(0, bottomRight.y, 0, BACKDROP_HEIGHT)
  floor.addColorStop(0, '#39434c')
  floor.addColorStop(0.35, '#1e252c')
  floor.addColorStop(1, '#0a0d11')
  context.fillStyle = floor
  context.fillRect(0, bottomRight.y, BACKDROP_WIDTH, BACKDROP_HEIGHT - bottomRight.y)

  // Back wall: cast concrete slabs, each a slightly different tone.
  const columns = 12
  const rows = 4
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) {
      const x = topLeft.x + (column * wallWidth) / columns
      const y = topLeft.y + (row * wallHeight) / rows
      const tone = 44 + noise() * 12 - row * 2
      context.fillStyle = `rgb(${tone}, ${tone + 7}, ${tone + 14})`
      context.fillRect(x, y, wallWidth / columns + 1, wallHeight / rows + 1)
      context.fillStyle = 'rgba(4, 7, 10, 0.55)'
      context.fillRect(x, y, 2, wallHeight / rows)
      context.fillRect(x, y, wallWidth / columns, 2)
      context.fillStyle = 'rgba(206, 226, 240, 0.07)'
      context.fillRect(x + 2, y + 2, wallWidth / columns - 3, 1)
    }
  }

  // Side walls: alternating structural ribs with a recessed strip light on every other one.
  const ribs = [0.95, 1.12, 1.32, 1.56, 1.86, 2.2, 2.65, ROOM_DEPTH]
  for (const side of [-1, 1]) {
    for (let index = 0; index < ribs.length - 1; index += 1) {
      const near = ribs[index]
      const far = ribs[index + 1]
      const depth = index / (ribs.length - 1)
      const tone = (index % 2 === 0 ? 20 : 30) + depth * 20
      const wallX = side * ROOM_HALF_WIDTH
      fillShape(context, `rgb(${tone}, ${tone + 5}, ${tone + 10})`, [
        project(wallX, ROOM_CEILING, near),
        project(wallX, ROOM_CEILING, far),
        project(wallX, ROOM_FLOOR, far),
        project(wallX, ROOM_FLOOR, near),
      ])
      if (index % 2 === 0) continue
      const middle = (near + far) / 2
      context.save()
      context.shadowColor = CYAN
      context.shadowBlur = 22
      fillShape(context, '#8bdcf5', [
        project(wallX, -420, middle),
        project(wallX, -420, middle + 0.025 * middle),
        project(wallX, 330, middle + 0.025 * middle),
        project(wallX, 330, middle),
      ])
      context.restore()
    }
  }

  // Ceiling with a row of light panels over each bay, and their reflections on the polished floor.
  const ceiling = context.createLinearGradient(0, 0, 0, topLeft.y)
  ceiling.addColorStop(0, '#080b0f')
  ceiling.addColorStop(1, '#1d242b')
  fillShape(context, ceiling, [
    { x: 0, y: 0 },
    { x: BACKDROP_WIDTH, y: 0 },
    project(ROOM_HALF_WIDTH, ROOM_CEILING, ROOM_DEPTH),
    project(-ROOM_HALF_WIDTH, ROOM_CEILING, ROOM_DEPTH),
  ])
  for (const bay of [-1080, 1080]) {
    for (const near of [1.8, 2.15, 2.65]) {
      const far = near * 1.1
      context.save()
      context.shadowColor = '#bfe9ff'
      context.shadowBlur = 34
      fillShape(context, '#e9f7ff', [
        project(bay - 210, ROOM_CEILING, near),
        project(bay + 210, ROOM_CEILING, near),
        project(bay + 210, ROOM_CEILING, far),
        project(bay - 210, ROOM_CEILING, far),
      ])
      context.restore()
      context.save()
      context.globalAlpha = 0.13
      context.filter = 'blur(9px)'
      fillShape(context, '#cfefff', [
        project(bay - 230, ROOM_FLOOR, near * 0.72),
        project(bay + 230, ROOM_FLOOR, near * 0.72),
        project(bay + 230, ROOM_FLOOR, far * 0.86),
        project(bay - 230, ROOM_FLOOR, far * 0.86),
      ])
      context.restore()
    }

    // The pool of light that keeps the dark drones readable against the wall.
    const pool = project(bay, -60, ROOM_DEPTH)
    context.save()
    context.globalCompositeOperation = 'lighter'
    const glow = context.createRadialGradient(pool.x, pool.y - 60, 10, pool.x, pool.y, 330)
    glow.addColorStop(0, 'rgba(120, 156, 180, 0.42)')
    glow.addColorStop(0.5, 'rgba(66, 100, 124, 0.2)')
    glow.addColorStop(1, 'rgba(20, 40, 56, 0)')
    context.fillStyle = glow
    context.fillRect(0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT)
    context.filter = 'blur(20px)'
    const cone = context.createLinearGradient(0, topLeft.y, 0, bottomRight.y + 60)
    cone.addColorStop(0, 'rgba(190, 226, 246, 0.24)')
    cone.addColorStop(1, 'rgba(120, 170, 200, 0)')
    fillShape(context, cone, [
      { x: pool.x - 60, y: topLeft.y },
      { x: pool.x + 60, y: topLeft.y },
      { x: pool.x + 230, y: bottomRight.y + 60 },
      { x: pool.x - 230, y: bottomRight.y + 60 },
    ])
    context.restore()
  }

  // Expansion joints and grime.
  context.strokeStyle = 'rgba(3, 5, 8, 0.5)'
  context.lineWidth = 2
  context.beginPath()
  for (let x = -3800; x <= 3800; x += 633) {
    const far = project(x, ROOM_FLOOR, ROOM_DEPTH)
    const near = project(x, ROOM_FLOOR, 0.95)
    context.moveTo(far.x, far.y)
    context.lineTo(near.x, near.y)
  }
  for (const depth of [1.3, 1.7, 2.3]) {
    const { y } = project(0, ROOM_FLOOR, depth)
    context.moveTo(0, y)
    context.lineTo(BACKDROP_WIDTH, y)
  }
  context.stroke()
  context.fillStyle = 'rgba(6, 9, 12, 0.7)'
  context.fillRect(topLeft.x, bottomRight.y - 6, wallWidth, 8)
  for (let index = 0; index < 9000; index += 1) {
    context.fillStyle = noise() > 0.5 ? 'rgba(214, 230, 240, 0.035)' : 'rgba(0, 0, 0, 0.09)'
    context.fillRect(noise() * BACKDROP_WIDTH, noise() * BACKDROP_HEIGHT, 1 + noise() * 3, 1 + noise() * 2)
  }

  const vignette = context.createRadialGradient(800, 430, 420, 800, 450, 980)
  vignette.addColorStop(0, 'rgba(4, 6, 10, 0)')
  vignette.addColorStop(1, 'rgba(4, 6, 10, 0.82)')
  context.fillStyle = vignette
  context.fillRect(0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT)
  return surface
}

export function drawDust(context: CanvasRenderingContext2D, now: number, shift: number): void {
  const span = VIEW_WIDTH + OVERSCAN * 2
  context.fillStyle = '#d5ecf8'
  for (const mote of MOTES) {
    const travelled = mote.x + (now / 1000) * mote.drift + shift * mote.depth + OVERSCAN
    const x = (((travelled % span) + span) % span) - OVERSCAN
    const y = mote.y + Math.sin(now / 2300 + mote.phase) * 10
    context.globalAlpha = 0.06 + mote.depth * 0.1
    context.fillRect(x, y, mote.depth * 1.6, mote.depth * 1.6)
  }
  context.globalAlpha = 1
}

/** Amber at 0, crimson at 1. */
export function heatColor(heat: number): string {
  const mix = (from: number, to: number): number => Math.round(from + (to - from) * heat)
  return `rgb(${mix(255, 220)}, ${mix(178, 20)}, ${mix(56, 60)})`
}

/** Plain gunmetal slab for when the cover image is missing. */
export function drawPlainCover(context: CanvasRenderingContext2D, x: number, half: number): void {
  const bottom = COVER_TOP + COVER_HEIGHT
  const metal = context.createLinearGradient(x - half, 0, x + half, 0)
  metal.addColorStop(0, '#1c2229')
  metal.addColorStop(0.4, '#3a424b')
  metal.addColorStop(1, '#14191f')
  fillShape(context, metal, [
    { x: x - half + 22, y: COVER_TOP },
    { x: x + half - 22, y: COVER_TOP },
    { x: x + half, y: COVER_TOP + 24 },
    { x: x + half, y: bottom },
    { x: x - half, y: bottom },
    { x: x - half, y: COVER_TOP + 24 },
  ])
  context.fillStyle = 'rgba(6, 9, 12, 0.6)'
  for (const y of [120, 260, 400]) context.fillRect(x - half * 0.7, y, half * 1.4, 3)
}

/** The cover's own light strips show whether the player is safe, exposed, or exposed for too long. */
export function drawCoverStatus(context: CanvasRenderingContext2D, x: number, { now, halfWidth, safe, heat }: CoverState): void {
  const top = COVER_TOP + COVER_HEIGHT * STRIP_TOP
  const height = COVER_HEIGHT * (STRIP_BOTTOM - STRIP_TOP)
  const throb = (Math.sin(now / (heat === null ? 240 : 130 - heat * 70)) + 1) / 2
  const color = heat === null ? CYAN : heatColor(heat)

  context.save()
  context.globalAlpha = heat !== null ? 0.8 + throb * 0.2 : safe ? 0.65 + throb * 0.35 : 0.4
  context.fillStyle = color
  context.shadowColor = color
  context.shadowBlur = heat !== null ? 18 + heat * 16 : safe ? 12 + throb * 12 : 4
  for (const side of [-1, 1]) context.fillRect(x + side * halfWidth * 2 * STRIP_X - 2, top, 4, height)
  context.restore()
}

/** A slim arc at the foot of the cover: the lit stretch is the current stance, the dot is the head. */
export function drawLeanGauge(context: CanvasRenderingContext2D, x: number, { stance, lean }: CoverState): void {
  const split = GAUGE_HALF_ANGLE * ENTER_RATIO
  const gap = 0.012
  const segments: readonly [LeanState, number, number][] = [
    ['LEFT', -GAUGE_HALF_ANGLE, -split - gap],
    ['CENTER', -split + gap, split - gap],
    ['RIGHT', split + gap, GAUGE_HALF_ANGLE],
  ]
  // Positive angles are to the right of the bottom of the circle.
  const arc = (from: number, to: number): void => {
    context.beginPath()
    context.arc(x, GAUGE_CENTER_Y, GAUGE_RADIUS, Math.PI / 2 - to, Math.PI / 2 - from)
    context.stroke()
  }

  context.save()
  context.lineCap = 'butt'
  context.strokeStyle = 'rgba(3, 6, 10, 0.85)'
  context.lineWidth = 7
  arc(-GAUGE_HALF_ANGLE - 0.01, GAUGE_HALF_ANGLE + 0.01)
  context.lineWidth = 3
  for (const [segment, from, to] of segments) {
    const active = segment === stance
    const color = segment === 'CENTER' ? CYAN : AMBER
    context.globalAlpha = active ? 1 : 0.24
    context.strokeStyle = color
    context.shadowColor = color
    context.shadowBlur = active ? 10 : 0
    arc(from, to)
  }

  const angle = Math.min(1, Math.max(-1, lean)) * GAUGE_HALF_ANGLE
  context.globalAlpha = 1
  context.fillStyle = '#eefaff'
  context.shadowColor = '#eefaff'
  context.shadowBlur = 8
  context.beginPath()
  context.arc(x + Math.sin(angle) * GAUGE_RADIUS, GAUGE_CENTER_Y + Math.cos(angle) * GAUGE_RADIUS, 4, 0, Math.PI * 2)
  context.fill()
  context.restore()
}
