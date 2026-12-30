import type { LeanState } from '../vision/leanMath'
import { GameAssets, type Sprite, type SpriteName } from './assets'
import {
  AlertSlot,
  cameraPose,
  coverPlacement,
  exposureHeat,
  FINAL_WARNING_MS,
  HIT_STOP_MS,
  HitStop,
  laneDim,
  placePopup,
  POPUP_MS,
  POPUP_RISE,
  stepSpring,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  worldToScreen,
  type CameraPose,
  type Point,
  type Spring,
} from './effects'
import { ROUND_DURATION_MS, SHOT_COOLDOWN_MS, type GameEngine, type GameEvent, type Lane, type Target, type TargetKind } from './gameEngine'
import { paceRace } from './pace'
import { COVER_HEIGHT, COVER_TOP, createBackdrop, drawCoverStatus, drawDust, drawLeanGauge, drawPlainCover, heatColor, type CoverState } from './scenery'

export { VIEW_HEIGHT, VIEW_WIDTH }

export function canvasBackingSize(cssWidth: number, cssHeight: number, devicePixelRatio: number): { width: number; height: number } {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  return {
    width: Math.max(1, Math.round(Math.max(0, cssWidth) * ratio)),
    height: Math.max(1, Math.round(Math.max(0, cssHeight) * ratio)),
  }
}

export function clientPointToView(
  clientX: number,
  clientY: number,
  bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): { x: number; y: number } {
  if (bounds.width <= 0 || bounds.height <= 0) return { x: 0, y: 0 }
  return {
    x: ((clientX - bounds.left) / bounds.width) * VIEW_WIDTH,
    y: ((clientY - bounds.top) / bounds.height) * VIEW_HEIGHT,
  }
}

export interface RenderView {
  readonly now: number
  readonly engine: GameEngine
  readonly stance: LeanState
  readonly video: HTMLVideoElement | null
  readonly pointer: { readonly x: number; readonly y: number } | null
  readonly benchmark?: { readonly label: string; readonly score: number } | null
  readonly attract?: boolean
  /** Continuous head position for the cover gauge, -1..1. Falls back to the stance. */
  readonly lean?: number
}

interface Popup {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly color: string
  readonly createdAt: number
}

interface Particle {
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly color: string
  readonly createdAt: number
  readonly lifetime: number
  readonly size: number
}

interface Shard {
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly spin: number
  readonly size: number
  readonly color: string
  readonly createdAt: number
}

/** Shockwave at the drone plus the muzzle trail that reached it from the cover edge. */
interface Impact {
  readonly x: number
  readonly y: number
  readonly lane: Lane
  readonly createdAt: number
}

const CYAN = '#00aeef'
const AMBER = '#ffb238'
const RED = '#ff4d5e'
const WHITE = '#eefaff'
const MUTED = '#7f9bb5'
const GOLD = '#ffd166'

const LANE_X: Record<Lane, number> = { LEFT: 200, RIGHT: 760 }
const SLOT_Y = [190, 335]
const LANE_SHIFT = 90
const CHEVRON_Y = 246
/** Drones are wider than they are tall, and so is the area that counts as a hit. */
const HIT_RADIUS_X = 58
const HIT_RADIUS_Y = 48
const DRONES: Record<TargetKind, { readonly sprite: SpriteName; readonly width: number; readonly glow: string }> = {
  HOSTILE: { sprite: 'hostile', width: 130, glow: '#ff3b4e' },
  ARMORED: { sprite: 'armored', width: 136, glow: '#ff9d2e' },
  OVERDRIVE: { sprite: 'hostile', width: 130, glow: '#ffd166' },
  DECOY: { sprite: 'decoy', width: 118, glow: '#35c8ff' },
}
const FLOOR_Y = 432
/** Room for a sprite's halo, as a fraction of its size. */
const GLOW_PADDING = 0.2
/** Lock ring around a drone at spawn and when it fires. */
const RING_START = 88
const RING_END = 60
const LASER_SNAP_MS = 70
/** The backdrop reaches past the view on every side, so drift, roll and shake never expose an edge. */
const BACKDROP_LEFT = -80
const BACKDROP_TOP = -26
const BACKDROP_WIDTH = 1120
const BACKDROP_DRIFT = 30
const PIP_WIDTH = 136
const PIP_HEIGHT = 82
const PIP_TOP = 423
/** Fracture lines on a cracked armoured drone, relative to its centre. */
const CRACKS: readonly (readonly Point[])[] = [
  [{ x: 14, y: -9 }, { x: 25, y: -17 }, { x: 31, y: -13 }, { x: 45, y: -27 }],
  [{ x: 17, y: 5 }, { x: 31, y: 9 }, { x: 37, y: 3 }, { x: 57, y: 10 }],
  [{ x: -13, y: 10 }, { x: -23, y: 19 }, { x: -21, y: 26 }, { x: -36, y: 32 }],
  [{ x: -15, y: -8 }, { x: -30, y: -12 }, { x: -37, y: -22 }],
]
const PARTICLE_MS = 420
const DISSOLVE_MS = 750
const SHARD_MS = 520
const SHOCKWAVE_MS = 340
const TRAIL_MS = 130
const RECOIL_MS = 130
const DAMAGE_MS = 450
const FONT = 'system-ui, "Segoe UI", sans-serif'

const CAMERA_TARGET: Record<LeanState, number> = { LEFT: -1, CENTER: 0, RIGHT: 1 }

/** `#rrggbb` with an alpha channel. */
function withAlpha(color: string, alpha: number): string {
  return `${color}${Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0')}`
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D
  private readonly assets: GameAssets
  private readonly glows = new Map<string, HTMLCanvasElement>()
  private standInBackdrop: HTMLCanvasElement | null = null
  private camera: Spring = { position: 0, velocity: 0 }
  private previousNow = 0
  private popups: Popup[] = []
  private particles: Particle[] = []
  private shards: Shard[] = []
  private impacts: Impact[] = []
  private readonly hitStop = new HitStop()
  private readonly grain: CanvasPattern | null
  private shakeUntil = 0
  private shakeStrength = 0
  private damagedAt = -Infinity
  private shotAt = -Infinity
  private exposedSince: number | null = null
  private readonly alerts = new AlertSlot()

  constructor(canvas: HTMLCanvasElement, assets = new GameAssets()) {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D is not supported in this browser.')
    this.canvas = canvas
    this.context = context
    this.assets = assets
    this.grain = this.createGrainPattern()
  }

  private createGrainPattern(): CanvasPattern | null {
    if (typeof document === 'undefined') return null
    const surface = document.createElement('canvas')
    surface.width = 128
    surface.height = 128
    const texture = surface.getContext('2d')
    if (!texture) return null

    const pixels = texture.createImageData(surface.width, surface.height)
    let seed = 0x4c434c52
    for (let index = 0; index < pixels.data.length; index += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const shade = 110 + (seed >>> 25)
      pixels.data[index] = shade
      pixels.data[index + 1] = shade
      pixels.data[index + 2] = shade
      pixels.data[index + 3] = 255
    }
    texture.putImageData(pixels, 0, 0)
    return this.context.createPattern(surface, 'repeat')
  }

  reset(): void {
    this.popups = []
    this.particles = []
    this.shards = []
    this.impacts = []
    this.hitStop.reset()
    this.camera = { position: 0, velocity: 0 }
    this.shakeUntil = 0
    this.damagedAt = -Infinity
    this.shotAt = -Infinity
    this.exposedSince = null
    this.alerts.clear()
  }

  private get cameraOffset(): number {
    return this.camera.position
  }

  /** `pointer` places the callout for a shot that hit nothing. */
  react(events: readonly GameEvent[], now: number, pointer: RenderView['pointer'] = null): void {
    for (const event of events) {
      if (event.type === 'PHASE') {
        this.alerts.push({ label: event.phase, color: event.phase === 'CLUTCH TIME' ? GOLD : CYAN, priority: 2, until: now + 1900 }, now)
        continue
      }

      if (event.type === 'TAG' || event.type === 'ARMOR_CRACK' || event.type === 'DECOY_TAG' || event.type === 'MISS') this.shotAt = now

      if (event.type === 'MISS' && pointer) this.popup(pointer.x, pointer.y, `MISS ${event.points}`, AMBER, now)
      else if (event.type === 'JIGGLE_BONUS') {
        this.popup(this.coverX(), 320, `+${event.points} JIGGLE`, GOLD, now)
      } else if (event.type === 'TAG' || event.type === 'ARMOR_CRACK' || event.type === 'DECOY_TAG' || event.type === 'DECOY_BONUS' || event.type === 'DECOY_EXPIRED' || event.type === 'DAMAGE') {
        const world = this.targetPosition(event.target, now)
        const { x, y } = worldToScreen(world, cameraPose(this.cameraOffset))
        if (event.type === 'TAG') {
          const label = event.target.kind === 'OVERDRIVE' ? `+${event.points} OVERDRIVE ×2` : `+${event.points} CLEAN`
          this.popup(x, y, label, event.target.kind === 'OVERDRIVE' ? GOLD : WHITE, now)
          if (event.streak >= 3) this.alerts.push({ label: `STREAK ×${event.streak}`, color: CYAN, priority: 1, until: now + 1050 }, now)
          this.shatter(world, event.target, now)
        } else if (event.type === 'ARMOR_CRACK') {
          this.popup(x, y, `+${event.points} ARMOR CRACK`, GOLD, now)
          this.spark(world, now)
          this.shake(now, 85, 3)
        } else if (event.type === 'DECOY_TAG') this.popup(x, y, `DECOY ${event.points}`, RED, now)
        else if (event.type === 'DECOY_BONUS') {
          this.popup(x, y, `+${event.points} DISCIPLINE`, CYAN, now)
          this.dissolve(world, now)
        } else if (event.type === 'DECOY_EXPIRED') this.dissolve(world, now)
        else this.alerts.push({ label: `CAUGHT! ${event.points}`, color: RED, priority: 2, until: now + 1050 }, now)
      }

      if (event.type === 'TAG') this.shake(now, 110, 4)
      if (event.type === 'DECOY_TAG') this.shake(now, 180, 6)
      if (event.type === 'DAMAGE') {
        this.shake(now, 320, 13)
        this.damagedAt = now
      }
    }
  }

  /** Converts pointer client coordinates to view coordinates. */
  toView(clientX: number, clientY: number): { x: number; y: number } {
    const bounds = this.canvas.getBoundingClientRect()
    return clientPointToView(clientX, clientY, bounds)
  }

  targetAt(x: number, y: number, targets: readonly Target[], now: number): number | null {
    let closest: number | null = null
    let closestDistance = 1
    const pose = cameraPose(this.cameraOffset)
    for (const target of targets) {
      const position = worldToScreen(this.targetPosition(target, now), pose)
      const distance = Math.hypot((position.x - x) / HIT_RADIUS_X, (position.y - y) / HIT_RADIUS_Y)
      if (distance <= closestDistance) {
        closest = target.id
        closestDistance = distance
      }
    }
    return closest
  }

  draw(view: RenderView): void {
    const { context } = this
    const { now, engine } = view
    const resized = this.resize()
    // Resizing clears the canvas, so a frozen frame still has to be repainted then.
    if (this.hitStop.holds(now) && engine.state === 'PLAYING' && !resized) return

    const elapsed = Math.min(100, Math.max(0, now - this.previousNow))
    this.previousNow = now
    this.camera = stepSpring(this.camera, CAMERA_TARGET[view.stance], elapsed)
    context.imageSmoothingQuality = 'high'
    if (engine.state !== 'PLAYING' || view.stance === 'CENTER') this.exposedSince = null
    else this.exposedSince ??= now
    const pose = cameraPose(this.cameraOffset)

    context.save()
    if (now < this.shakeUntil) {
      context.translate((Math.random() - 0.5) * this.shakeStrength, (Math.random() - 0.5) * this.shakeStrength)
    }
    context.save()
    this.applyPose(pose)
    this.drawRange(view)
    context.restore()
    context.save()
    this.applyPose(pose)
    for (const target of engine.targets) this.drawTarget(target, view)
    if (engine.state === 'PLAYING') this.drawLaneShade()
    // Beams stay bright in a dimmed lane, and end behind the cover that blocks them.
    for (const target of engine.targets) this.drawLaser(target, now)
    this.drawPillar(view)
    if (engine.state === 'PLAYING') this.drawThreatChevrons(view)
    if (engine.state === 'PLAYING' && !view.attract) this.drawGamePip(view.video)
    this.drawImpacts(now)
    this.drawShards(now)
    this.drawParticles(now)
    context.restore()
    context.restore()

    this.drawDamageVignette(now)
    this.drawGrain()
    if (engine.state === 'PLAYING' && !view.attract) this.drawHud(view)
    this.drawAlert(view)
    this.drawPopups(now)
    if (engine.state === 'CALIBRATING') this.drawCalibrationPreview(view.video)
    if (engine.state === 'PLAYING' && !view.attract) this.drawCrosshair(view)
  }

  private resize(): boolean {
    const { width, height } = canvasBackingSize(this.canvas.clientWidth, this.canvas.clientHeight, window.devicePixelRatio)
    const changed = this.canvas.width !== width || this.canvas.height !== height
    if (changed) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.context.setTransform(width / VIEW_WIDTH, 0, 0, height / VIEW_HEIGHT, 0, 0)
    return changed
  }

  private applyPose({ roll, scaleX, shiftX }: CameraPose): void {
    const { context } = this
    context.translate(VIEW_WIDTH / 2, VIEW_HEIGHT / 2)
    context.rotate(roll)
    context.scale(scaleX, 1)
    context.translate(-VIEW_WIDTH / 2 - shiftX, -VIEW_HEIGHT / 2)
  }

  private shake(now: number, duration: number, strength: number): void {
    this.shakeUntil = now + duration
    this.shakeStrength = strength
  }

  private popup(x: number, y: number, text: string, color: string, createdAt: number): void {
    const column = Math.min(VIEW_WIDTH - 90, Math.max(90, x))
    this.popups.push({ x: column, y: placePopup(this.popups, column, y, createdAt), text, color, createdAt })
  }

  /** Effects start after the hit-stop, so the impact frame shows them at their first instant. */
  private shatter({ x, y }: Point, { lane, kind }: Target, now: number): void {
    const createdAt = now + HIT_STOP_MS
    this.hitStop.trigger()
    this.impacts.push({ x, y, lane, createdAt })

    // Mostly dark hull plates, with a few pieces still lit by the drone's core.
    for (let index = 0; index < 18; index += 1) {
      const angle = (index / 18) * Math.PI * 2 + Math.random() * 0.4
      const speed = 110 + Math.random() * 250
      this.shards.push({
        x: x + Math.cos(angle) * 14,
        y: y + Math.sin(angle) * 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        spin: (Math.random() - 0.5) * 22,
        size: 3 + Math.random() * 6,
        color: index % 5 === 0 ? DRONES[kind].glow : index % 2 === 0 ? '#2a3139' : '#59646f',
        createdAt,
      })
    }
    this.sparks({ x, y }, DRONES[kind].glow, 22, createdAt)

    const edge = this.muzzle(lane)
    for (let index = 0; index < 12; index += 1) {
      const angle = Math.atan2(y - edge.y, x - edge.x) + (Math.random() - 0.5) * 1.2
      const speed = 90 + Math.random() * 260
      this.particles.push({
        x: edge.x,
        y: edge.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: index % 3 === 0 ? WHITE : CYAN,
        createdAt,
        lifetime: PARTICLE_MS / 2,
        size: 4,
      })
    }
  }

  /** Light burst for armour that cracks but holds. */
  private spark(at: Point, now: number): void {
    this.sparks(at, DRONES.ARMORED.glow, 16, now)
  }

  private sparks({ x, y }: Point, color: string, count: number, createdAt: number): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2
      const speed = 80 + Math.random() * 300
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: index % 4 === 0 ? WHITE : color,
        createdAt,
        lifetime: PARTICLE_MS,
        size: 1.5 + Math.random() * 2,
      })
    }
  }

  /** An ignored decoy breaks up into slow, harmless motes along its own outline. */
  private dissolve({ x, y }: Point, createdAt: number): void {
    for (let index = 0; index < 36; index += 1) {
      const along = (index / 36) * 4
      const side = Math.floor(along)
      const [fromX, fromY] = [[0, -58], [57, 0], [0, 58], [-57, 0]][side]
      const [toX, toY] = [[57, 0], [0, 58], [-57, 0], [0, -58]][side]
      const offsetX = fromX + (toX - fromX) * (along - side)
      const offsetY = fromY + (toY - fromY) * (along - side)
      this.particles.push({
        x: x + offsetX,
        y: y + offsetY,
        vx: offsetX * (0.3 + Math.random()),
        vy: offsetY * 0.4 - 20 - Math.random() * 40,
        color: index % 5 === 0 ? WHITE : CYAN,
        createdAt,
        lifetime: DISSOLVE_MS,
        size: 2 + Math.random() * 2,
      })
    }
  }

  private coverX(): number {
    return coverPlacement(this.cameraOffset).x
  }

  /** The cover edge the player is shooting around. */
  private muzzle(lane: Lane): Point {
    const { x, halfWidth } = coverPlacement(this.cameraOffset)
    return { x: x + (lane === 'LEFT' ? -halfWidth : halfWidth), y: 300 }
  }

  private targetPosition(target: Target, now: number): { x: number; y: number } {
    return {
      x: LANE_X[target.lane] + target.offsetX * 40 + (target.slot === 0 ? -20 : 20) - this.cameraOffset * LANE_SHIFT,
      y: SLOT_Y[target.slot] + target.offsetY * 28 + Math.sin(now / 260 + target.id) * 5,
    }
  }

  /** Everything behind the drones. The backdrop drifts against the lean, slower than the lanes do. */
  private drawRange({ now, engine }: RenderView): void {
    const { context } = this
    const breathe = 1 + (Math.sin(now / 2600) + 1) * 0.003
    const width = BACKDROP_WIDTH * breathe
    const height = (width * 9) / 16
    const x = BACKDROP_LEFT - (width - BACKDROP_WIDTH) / 2 - this.cameraOffset * BACKDROP_DRIFT
    const y = BACKDROP_TOP - (height - (BACKDROP_WIDTH * 9) / 16) / 2

    const backdrop = this.assets.backdrop
    if (backdrop) this.drawSource(backdrop, x, y, width, height)
    else {
      this.standInBackdrop ??= createBackdrop()
      if (this.standInBackdrop) context.drawImage(this.standInBackdrop, x, y, width, height)
      else {
        context.fillStyle = '#080c14'
        context.fillRect(x, y, width, height)
      }
    }

    drawDust(context, now, -this.cameraOffset * LANE_SHIFT)
    if (engine.phase === 'CLUTCH TIME') {
      const lighting = context.createLinearGradient(0, 0, VIEW_WIDTH, VIEW_HEIGHT)
      lighting.addColorStop(0, 'rgba(255, 54, 74, 0.09)')
      lighting.addColorStop(0.52, 'rgba(255, 171, 53, 0.04)')
      lighting.addColorStop(1, 'rgba(255, 54, 74, 0.09)')
      context.fillStyle = lighting
      context.fillRect(x, y, width, height)
    }
  }

  private drawSource({ image, source }: Sprite, x: number, y: number, width: number, height: number): void {
    this.context.drawImage(image, source.x, source.y, source.width, source.height, x, y, width, height)
  }

  /** A coloured halo in the shape of the sprite, baked once per colour. The sprite itself is not included. */
  private drawGlow(name: SpriteName, color: string, x: number, y: number, width: number, height: number): void {
    const key = `${name} ${color}`
    let glow = this.glows.get(key)
    if (glow === undefined) {
      glow = this.bakeGlow(name, color) ?? undefined
      // Not remembered until the image has loaded.
      if (glow) this.glows.set(key, glow)
    }
    if (!glow) return
    const padX = width * GLOW_PADDING
    const padY = height * GLOW_PADDING
    this.context.drawImage(glow, x - padX, y - padY, width + padX * 2, height + padY * 2)
  }

  private bakeGlow(name: SpriteName, color: string): HTMLCanvasElement | null {
    const sprite = this.assets.sprite(name)
    if (!sprite || typeof document === 'undefined') return null
    const width = 320
    const height = (width * sprite.source.height) / sprite.source.width
    const surface = document.createElement('canvas')
    surface.width = width * (1 + GLOW_PADDING * 2)
    surface.height = height * (1 + GLOW_PADDING * 2)
    const context = surface.getContext('2d')
    if (!context) return null
    // The sprite is painted off the canvas and only its shadow lands on it.
    context.shadowColor = color
    context.shadowBlur = width * GLOW_PADDING * 0.6
    context.shadowOffsetX = 2000
    const { image, source } = sprite
    for (let pass = 0; pass < 2; pass += 1) {
      context.drawImage(image, source.x, source.y, source.width, source.height, width * GLOW_PADDING - 2000, height * GLOW_PADDING, width, height)
    }
    return surface
  }

  private drawPillar({ now, stance, engine, lean }: RenderView): void {
    const { context } = this
    const playing = engine.state === 'PLAYING'
    const { x, halfWidth } = coverPlacement(this.cameraOffset)
    const state: CoverState = {
      now,
      halfWidth,
      stance,
      lean: lean ?? this.cameraOffset,
      safe: playing && stance === 'CENTER',
      heat: this.exposedSince === null ? null : exposureHeat(now - this.exposedSince),
    }
    const left = x - halfWidth
    const width = halfWidth * 2

    // A dark halo lifts the cover off the range; its colour then says safe or exposed too long.
    context.save()
    this.drawGlow('cover', '#000000', left, COVER_TOP, width, COVER_HEIGHT)
    if (state.heat !== null) {
      context.globalAlpha = 0.75 + Math.sin(now / 90) * 0.2
      this.drawGlow('cover', heatColor(Math.round(state.heat * 4) / 4), left, COVER_TOP, width, COVER_HEIGHT)
    } else if (state.safe) {
      context.globalAlpha = 0.4 + Math.sin(now / 240) * 0.18
      this.drawGlow('cover', CYAN, left, COVER_TOP, width, COVER_HEIGHT)
    }
    context.restore()

    const sprite = this.assets.sprite('cover')
    if (sprite) this.drawSource(sprite, left, COVER_TOP, width, COVER_HEIGHT)
    else drawPlainCover(context, x, halfWidth)
    drawCoverStatus(context, x, state)
    drawLeanGauge(context, x, state)
  }

  /** A thin sight line that snaps from the drone to the cover edge just before it fires. */
  private drawLaser(target: Target, now: number): void {
    const remaining = target.expiresAt - now
    if (target.kind === 'DECOY' || remaining > FINAL_WARNING_MS) return

    const { context } = this
    const from = this.targetPosition(target, now)
    const edge = this.muzzle(target.lane)
    const reach = Math.min(1, (FINAL_WARNING_MS - remaining) / LASER_SNAP_MS)
    const inward = target.lane === 'LEFT' ? 16 : -16
    const x = from.x + (edge.x + inward - from.x) * reach
    const y = from.y + (edge.y - from.y) * reach

    context.save()
    context.lineCap = 'round'
    context.shadowColor = '#ff1f3a'
    context.shadowBlur = 12
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(x, y)
    context.lineWidth = 2.4
    context.strokeStyle = '#ff2f48'
    context.stroke()
    context.lineWidth = 0.9
    context.strokeStyle = '#ffd9dd'
    context.stroke()
    context.restore()
  }

  private drawTarget(target: Target, { now }: RenderView): void {
    const { context } = this
    const { x, y } = this.targetPosition(target, now)
    const { sprite: name, width, glow } = DRONES[target.kind]
    const sprite = this.assets.sprite(name)
    const height = sprite ? (width * sprite.source.height) / sprite.source.width : width * 0.55
    const charge = Math.min(1, Math.max(0, (now - target.spawnedAt) / (target.expiresAt - target.spawnedAt)))
    const appear = Math.min(1, Math.max(0, (now - target.spawnedAt) / 140))

    context.save()
    context.globalAlpha = appear
    this.drawFloorShadow(x, width, glow)

    context.translate(x, y)
    context.rotate(Math.sin(now / 620 + target.id) * 0.03)
    context.scale(0.8 + appear * 0.2, 0.8 + appear * 0.2)
    const back = context.createRadialGradient(0, 0, 6, 0, 0, width * 0.72)
    back.addColorStop(0, withAlpha(glow, 0.34))
    back.addColorStop(1, withAlpha(glow, 0))
    context.fillStyle = back
    context.fillRect(-width, -width, width * 2, width * 2)
    this.drawGlow(name, glow, -width / 2, -height / 2, width, height)
    if (sprite) this.drawSource(sprite, -width / 2, -height / 2, width, height)
    else this.drawPlainDrone(target.kind, width)

    if (target.kind === 'DECOY') this.drawHoldLabel()
    else {
      this.drawCore(target, charge, now)
      if (target.armorCracked) this.drawCracks(target.id, now)
      this.drawLockRing(target, charge, now)
      if (target.kind === 'OVERDRIVE') this.text('2×', 0, -height / 2 - 12, 16, GOLD, 'center')
    }
    context.restore()
  }

  /** A soft contact shadow with a little of the drone's own light in it. */
  private drawFloorShadow(x: number, width: number, glow: string): void {
    const { context } = this
    context.save()
    context.translate(x, FLOOR_Y)
    context.scale(1, 0.2)
    for (const [color, radius, alpha] of [['#000000', width * 0.62, 0.6], [glow, width * 0.8, 0.22]] as const) {
      const pool = context.createRadialGradient(0, 0, 0, 0, 0, radius)
      pool.addColorStop(0, withAlpha(color, alpha))
      pool.addColorStop(1, withAlpha(color, 0))
      context.fillStyle = pool
      context.fillRect(-radius, -radius, radius * 2, radius * 2)
    }
    context.restore()
  }

  /** The optic brightens with the charge, and strobes white in the last moments before firing. */
  private drawCore({ kind, armorCracked, expiresAt, id }: Target, charge: number, now: number): void {
    const { context } = this
    const remaining = expiresAt - now
    const strobe = remaining <= FINAL_WARNING_MS && Math.floor(remaining / 62) % 2 === 0
    const pulse = armorCracked ? 0.75 + Math.sin(now / 55 + id) * 0.25 : 0.35 + charge * 0.4 + Math.sin(now / 160 + id) * 0.08
    const radius = armorCracked ? 32 : 18 + charge * 8

    context.save()
    context.globalCompositeOperation = 'lighter'
    const core = context.createRadialGradient(0, 0, 0, 0, 0, radius)
    core.addColorStop(0, strobe || armorCracked ? 'rgba(255, 250, 235, 0.95)' : withAlpha(DRONES[kind].glow, pulse))
    core.addColorStop(0.35, withAlpha(armorCracked ? '#ffb238' : DRONES[kind].glow, pulse * 0.7))
    core.addColorStop(1, withAlpha(DRONES[kind].glow, 0))
    context.fillStyle = core
    context.fillRect(-radius, -radius, radius * 2, radius * 2)
    context.restore()
  }

  private drawCracks(id: number, now: number): void {
    const { context } = this
    context.save()
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.shadowColor = '#ff8a1f'
    context.shadowBlur = 10
    for (const [width, color] of [[3, 'rgba(255, 138, 31, 0.85)'], [1.2, '#fff3d6']] as const) {
      context.lineWidth = width
      context.strokeStyle = color
      context.beginPath()
      for (const crack of CRACKS) crack.forEach(({ x, y }, index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)))
      context.stroke()
    }
    // Short-lived embers spit from the crack tips.
    CRACKS.forEach((crack, index) => {
      const tip = crack[crack.length - 1]
      const age = (now / 420 + index * 0.27 + id * 0.13) % 1
      context.globalAlpha = 1 - age
      context.fillStyle = '#ffd27a'
      context.fillRect(tip.x * (1 + age * 0.35), tip.y + age * age * 26, 2, 2)
    })
    context.restore()
  }

  /** One thin circle that closes on the drone; the bright part is how much of the charge has gone. */
  private drawLockRing({ expiresAt, kind }: Target, charge: number, now: number): void {
    const { context } = this
    const firing = expiresAt - now <= FINAL_WARNING_MS
    const color = firing ? '#ff5a6c' : DRONES[kind].glow
    const radius = RING_START + (RING_END - RING_START) * charge

    context.save()
    context.strokeStyle = withAlpha(color, 0.35)
    context.lineWidth = 1
    context.beginPath()
    context.arc(0, 0, radius, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = color
    context.shadowColor = color
    context.shadowBlur = firing ? 12 : 5
    context.lineWidth = firing ? 2.4 : 1.6
    context.beginPath()
    context.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2)
    context.stroke()
    context.restore()
  }

  private drawHoldLabel(): void {
    const { context } = this
    context.fillStyle = 'rgba(4, 18, 28, 0.88)'
    this.chamfer(-24, 24, 48, 17, 4)
    context.fill()
    this.text('HOLD', 0, 37, 12, '#b9f2ff', 'center')
  }

  /** Simple silhouettes for when a drone image is missing. */
  private drawPlainDrone(kind: TargetKind, width: number): void {
    const { context } = this
    const half = width / 2
    const points = kind === 'DECOY'
      ? [[0, -half], [half, 0], [0, half], [-half, 0]]
      : [[0, -30], [30, -22], [half, 2], [22, 28], [-22, 28], [-half, 2], [-30, -22]]
    context.beginPath()
    for (const [x, y] of points) context.lineTo(x, y)
    context.closePath()
    context.fillStyle = kind === 'DECOY' ? 'rgba(0, 174, 239, 0.25)' : kind === 'ARMORED' ? '#3b434c' : '#232a32'
    context.fill()
    context.strokeStyle = kind === 'DECOY' ? '#91eaff' : '#74818d'
    context.lineWidth = kind === 'ARMORED' ? 4 : 2
    context.stroke()
  }

  /** Darkens each lane up to the middle of the cover, heaviest at the outer edge. */
  private drawLaneShade(): void {
    const { context } = this
    const { x: seam, halfWidth } = coverPlacement(this.cameraOffset)
    for (const [lane, outer] of [['LEFT', -80], ['RIGHT', VIEW_WIDTH + 80]] as const) {
      const dim = laneDim(lane, this.cameraOffset)
      if (dim < 0.01) continue

      const shade = context.createLinearGradient(outer, 0, seam, 0)
      shade.addColorStop(0, `rgba(3, 6, 12, ${Math.min(1, dim * 1.4)})`)
      // Fades out behind the cover, so no edge shows in the gap above it.
      const coverEdge = Math.max(0, 1 - halfWidth / Math.abs(seam - outer))
      shade.addColorStop(coverEdge, `rgba(3, 6, 12, ${dim})`)
      shade.addColorStop(1, 'rgba(3, 6, 12, 0)')
      context.fillStyle = shade
      context.fillRect(Math.min(outer, seam), -80, Math.abs(seam - outer), VIEW_HEIGHT + 160)
    }
  }

  /** Arrows on the cover's edges point at drones in every lane the player is not looking down. */
  private drawThreatChevrons({ engine, stance, now }: RenderView): void {
    const { context } = this
    const cover = coverPlacement(this.cameraOffset)
    for (const [lane, direction] of [['LEFT', -1], ['RIGHT', 1]] as const) {
      const drones = engine.targets.filter((target) => target.lane === lane)
      if (lane === stance || drones.length === 0) continue

      const hostiles = drones.filter(({ kind }) => kind !== 'DECOY')
      const charge = Math.max(0, ...hostiles.map(({ spawnedAt, expiresAt }) => Math.min(1, (now - spawnedAt) / (expiresAt - spawnedAt))))
      const color = hostiles.length === 0 ? CYAN : charge > 0.65 ? RED : AMBER
      // Just inside the light strip, which stays on screen through a full lean.
      const x = cover.x + direction * (cover.halfWidth - 46)
      const pulse = (Math.sin(now / (charge > 0.65 ? 45 : 130)) + 1) / 2

      context.save()
      context.fillStyle = color
      context.shadowColor = color
      context.shadowBlur = 8 + pulse * 10
      context.globalAlpha = 0.7 + pulse * 0.3
      context.beginPath()
      context.moveTo(x + direction * 9, CHEVRON_Y)
      context.lineTo(x - direction * 6, CHEVRON_Y - 12)
      context.lineTo(x - direction * 6, CHEVRON_Y + 12)
      context.closePath()
      context.fill()
      context.restore()
    }
  }

  private drawHud({ engine, benchmark }: RenderView): void {
    const { context } = this
    const { score } = engine.getMetrics()
    const seconds = Math.ceil(engine.timeRemainingMs / 1000)

    this.panel(14, 14, 180, 70)
    this.text('SCORE', 28, 35, 11, MUTED)
    this.text(String(score), 28, 70, 30, WHITE)
    this.text('STREAK', 128, 35, 11, MUTED)
    this.text(`×${engine.currentStreak}`, 128, 70, 24, CYAN)

    this.panel(VIEW_WIDTH / 2 - 55, 14, 110, 56)
    this.text(String(seconds), VIEW_WIDTH / 2, 55, 36, seconds <= 10 ? AMBER : WHITE, 'center')

    if (benchmark) {
      const race = paceRace(score, benchmark.score, ROUND_DURATION_MS - engine.timeRemainingMs)
      const x = 225
      const y = 78
      const width = 510
      this.panel(x, y, width, 42)
      this.text('YOU', x + 12, y + 26, 10, CYAN)
      const trackX = x + 48
      const trackY = y + 14
      const trackWidth = 315
      context.fillStyle = 'rgba(255,255,255,0.11)'
      context.fillRect(trackX, trackY, trackWidth, 14)
      context.fillStyle = 'rgba(255,209,102,0.48)'
      context.fillRect(trackX, trackY, trackWidth * race.recordProgress, 14)
      context.fillStyle = CYAN
      context.fillRect(trackX, trackY + 8, trackWidth * race.playerProgress, 6)
      const targetX = trackX + trackWidth * race.recordProgress
      context.fillStyle = WHITE
      context.fillRect(targetX - 1, trackY - 3, 2, 20)
      this.text(benchmark.label, x + width - 94, y + 16, 10, GOLD)
      this.text(`${race.delta >= 0 ? '+' : ''}${race.delta}`, x + width - 14, y + 28, 16, race.delta >= 0 ? CYAN : AMBER, 'right')
    }
  }

  /** Set into the foot of the cover, so it can never sit in a shooting lane. */
  private drawGamePip(video: HTMLVideoElement | null): void {
    if (!video) return
    const { context } = this
    const x = this.coverX() - PIP_WIDTH / 2
    const ready = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0

    context.save()
    this.chamfer(x, PIP_TOP, PIP_WIDTH, PIP_HEIGHT, 8)
    context.fillStyle = '#05080c'
    context.fill()
    context.save()
    context.clip()
    if (ready) this.drawMirrored(video, x, PIP_TOP, PIP_WIDTH, PIP_HEIGHT)
    else this.text('CAMERA READY', x + PIP_WIDTH / 2, PIP_TOP + 46, 11, CYAN, 'center')
    context.fillStyle = 'rgba(4, 8, 12, 0.78)'
    context.fillRect(x, PIP_TOP + PIP_HEIGHT - 15, PIP_WIDTH, 15)
    context.restore()
    context.strokeStyle = 'rgba(0, 174, 239, 0.8)'
    context.lineWidth = 1.4
    this.chamfer(x, PIP_TOP, PIP_WIDTH, PIP_HEIGHT, 8)
    context.stroke()
    context.fillStyle = CYAN
    context.beginPath()
    context.arc(x + PIP_WIDTH / 2 - 30, PIP_TOP + PIP_HEIGHT - 7.5, 2.4, 0, Math.PI * 2)
    context.fill()
    this.text('ON-DEVICE', x + PIP_WIDTH / 2 + 4, PIP_TOP + PIP_HEIGHT - 4.5, 8.5, '#c6f0ff', 'center')
    context.restore()
  }

  /** The single slot for phase, streak and hit messages, under the timer or the pace bar. */
  private drawAlert({ now, benchmark }: RenderView): void {
    const alert = this.alerts.current(now)
    if (!alert) return

    const { context } = this
    const y = benchmark ? 126 : 78
    context.save()
    context.globalAlpha = Math.min(1, (alert.until - now) / 180)
    this.panel(VIEW_WIDTH / 2 - 112, y, 224, 36, alert.color)
    this.text(alert.label, VIEW_WIDTH / 2, y + 24, 16, alert.color, 'center')
    context.restore()
  }

  private drawGrain(): void {
    if (!this.grain) return
    const { context } = this
    context.save()
    context.globalAlpha = 0.04
    context.fillStyle = this.grain
    context.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT)
    context.restore()
  }


  private drawCalibrationPreview(video: HTMLVideoElement | null): void {
    this.panel(272, 112, 416, 260)
    if (video) this.drawMirrored(video, 280, 120, 400, 225)
    this.text('◈ Camera stays on this device — never saved', VIEW_WIDTH / 2, 363, 12, CYAN, 'center')
  }

  private drawMirrored(video: HTMLVideoElement, x: number, y: number, width: number, height: number): void {
    const { context } = this
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return

    const scale = Math.max(width / video.videoWidth, height / video.videoHeight)
    const sourceWidth = width / scale
    const sourceHeight = height / scale

    context.save()
    context.translate(x + width, y)
    context.scale(-1, 1)
    context.drawImage(
      video,
      (video.videoWidth - sourceWidth) / 2,
      (video.videoHeight - sourceHeight) / 2,
      sourceWidth,
      sourceHeight,
      0,
      0,
      width,
      height,
    )
    context.restore()
  }

  private drawDamageVignette(now: number): void {
    const strength = 1 - (now - this.damagedAt) / DAMAGE_MS
    if (strength <= 0) return

    const { context } = this
    const vignette = context.createRadialGradient(VIEW_WIDTH / 2, VIEW_HEIGHT / 2, 190, VIEW_WIDTH / 2, VIEW_HEIGHT / 2, 560)
    vignette.addColorStop(0, 'rgba(255, 40, 60, 0)')
    vignette.addColorStop(1, `rgba(255, 40, 60, ${0.85 * strength})`)
    context.fillStyle = vignette
    context.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT)
  }

  private drawParticles(now: number): void {
    const { context } = this
    this.particles = this.particles.filter(({ createdAt, lifetime }) => now - createdAt < lifetime)
    for (const particle of this.particles) {
      const age = Math.max(0, now - particle.createdAt)
      const seconds = age / 1000
      const half = particle.size / 2
      context.globalAlpha = 1 - age / particle.lifetime
      context.fillStyle = particle.color
      context.fillRect(particle.x + particle.vx * seconds - half, particle.y + particle.vy * seconds - half, particle.size, particle.size)
    }
    context.globalAlpha = 1
  }

  private drawPopups(now: number): void {
    this.popups = this.popups.filter(({ createdAt }) => now - createdAt < POPUP_MS)
    for (const popup of this.popups) {
      const age = Math.max(0, now - popup.createdAt) / POPUP_MS
      this.context.globalAlpha = 1 - age * age
      this.context.shadowColor = '#04070b'
      this.context.shadowBlur = 6
      this.text(popup.text, popup.x, popup.y - 46 - age * POPUP_RISE, 18, popup.color, 'center')
    }
    this.context.shadowBlur = 0
    this.context.globalAlpha = 1
  }

  private drawCrosshair({ pointer, stance, engine, now }: RenderView): void {
    if (!pointer) return

    const { context } = this
    const recoil = Math.max(0, 1 - (now - this.shotAt) / RECOIL_MS)
    const x = pointer.x
    const y = pointer.y - recoil * 7
    const spread = recoil * 7
    context.strokeStyle = stance === 'CENTER' ? MUTED : WHITE
    context.lineWidth = 2
    context.beginPath()
    context.arc(x, y, 11 + spread / 2, 0, Math.PI * 2)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      context.moveTo(x + dx * (6 + spread), y + dy * (6 + spread))
      context.lineTo(x + dx * (19 + spread), y + dy * (19 + spread))
    }
    context.stroke()

    const cooldown = engine.cooldownRemainingMs(now) / SHOT_COOLDOWN_MS
    if (cooldown <= 0) return
    context.strokeStyle = AMBER
    context.lineWidth = 4
    context.beginPath()
    context.arc(x, y, 27, -Math.PI / 2, -Math.PI / 2 + cooldown * Math.PI * 2)
    context.stroke()
  }

  private panel(x: number, y: number, width: number, height: number, accent = CYAN): void {
    const { context } = this
    const metal = context.createLinearGradient(0, y, 0, y + height)
    metal.addColorStop(0, 'rgba(34, 42, 51, 0.92)')
    metal.addColorStop(1, 'rgba(12, 16, 22, 0.94)')
    context.fillStyle = metal
    context.strokeStyle = 'rgba(126, 150, 168, 0.4)'
    context.lineWidth = 1
    this.chamfer(x, y, width, height, 9)
    context.fill()
    context.stroke()
    context.fillStyle = accent
    context.fillRect(x + 9, y - 0.5, Math.min(34, width / 3), 2)
  }

  /** Traces a rectangle with its top-left and bottom-right corners cut. */
  private chamfer(x: number, y: number, width: number, height: number, cut: number): void {
    const { context } = this
    context.beginPath()
    context.moveTo(x + cut, y)
    context.lineTo(x + width, y)
    context.lineTo(x + width, y + height - cut)
    context.lineTo(x + width - cut, y + height)
    context.lineTo(x, y + height)
    context.lineTo(x, y + cut)
    context.closePath()
  }

  private text(value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left'): void {
    const { context } = this
    context.font = `700 ${size}px ${FONT}`
    context.fillStyle = color
    context.textAlign = align
    context.fillText(value, x, y)
  }

  private drawImpacts(now: number): void {
    const { context } = this
    this.impacts = this.impacts.filter(({ createdAt }) => now - createdAt < SHOCKWAVE_MS)
    for (const impact of this.impacts) {
      const age = Math.max(0, now - impact.createdAt)
      const progress = age / SHOCKWAVE_MS

      if (age < TRAIL_MS) {
        const edge = this.muzzle(impact.lane)
        const fade = 1 - age / TRAIL_MS
        context.globalAlpha = fade
        for (const [width, color] of [[5, 'rgba(120, 214, 255, 0.35)'], [1.6, WHITE]] as const) {
          context.lineWidth = width
          context.strokeStyle = color
          context.beginPath()
          context.moveTo(edge.x, edge.y)
          context.lineTo(impact.x, impact.y)
          context.stroke()
        }
        for (const [point, radius] of [[edge, 30], [impact, 46]] as const) {
          const flash = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius)
          flash.addColorStop(0, 'rgba(255, 255, 255, 0.95)')
          flash.addColorStop(0.3, 'rgba(178, 230, 255, 0.5)')
          flash.addColorStop(1, 'rgba(120, 214, 255, 0)')
          context.fillStyle = flash
          context.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2)
        }
      }

      context.globalAlpha = (1 - progress) * 0.85
      context.strokeStyle = '#d8f3ff'
      context.lineWidth = 0.8 + 2.6 * (1 - progress)
      context.beginPath()
      context.arc(impact.x, impact.y, 24 + 62 * Math.sqrt(progress), 0, Math.PI * 2)
      context.stroke()
    }
    context.globalAlpha = 1
  }

  private drawShards(now: number): void {
    const { context } = this
    this.shards = this.shards.filter(({ createdAt }) => now - createdAt < SHARD_MS)
    for (const shard of this.shards) {
      const age = Math.max(0, now - shard.createdAt)
      const seconds = age / 1000
      context.save()
      context.globalAlpha = 1 - age / SHARD_MS
      context.translate(shard.x + shard.vx * seconds, shard.y + shard.vy * seconds + 260 * seconds * seconds)
      context.rotate(shard.spin * seconds)
      context.fillStyle = shard.color
      context.beginPath()
      context.moveTo(0, -shard.size)
      context.lineTo(shard.size * 0.8, shard.size * 0.5)
      context.lineTo(-shard.size * 0.5, shard.size * 0.8)
      context.closePath()
      context.fill()
      context.restore()
    }
  }
}
