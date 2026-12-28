import type { LeanState } from '../vision/leanMath'
import type { GameEngine, GameEvent, Lane, Target } from './gameEngine'

export const VIEW_WIDTH = 960
export const VIEW_HEIGHT = 540

export interface RenderView {
  readonly now: number
  readonly engine: GameEngine
  readonly stance: LeanState
  readonly video: HTMLVideoElement | null
  readonly pointer: { readonly x: number; readonly y: number } | null
}

interface Popup {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly color: string
  readonly createdAt: number
}

const CYAN = '#2ee6ff'
const AMBER = '#ffb238'
const RED = '#ff4d5e'
const WHITE = '#eefaff'
const MUTED = '#7f9bb5'

const LANE_X: Record<Lane, number> = { LEFT: 200, RIGHT: 760 }
const SLOT_Y = [190, 335]
const LANE_SHIFT = 90
const PILLAR_SHIFT = 170
const HIT_RADIUS = 48
const POPUP_MS = 900
const FONT = 'system-ui, "Segoe UI", sans-serif'

const CAMERA_TARGET: Record<LeanState, number> = { LEFT: -1, CENTER: 0, RIGHT: 1 }

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D
  private cameraOffset = 0
  private previousNow = 0
  private popups: Popup[] = []
  private shakeUntil = 0
  private shakeStrength = 0
  private damagedAt = -Infinity

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D is not supported in this browser.')
    this.canvas = canvas
    this.context = context
  }

  reset(): void {
    this.popups = []
    this.cameraOffset = 0
    this.shakeUntil = 0
    this.damagedAt = -Infinity
  }

  react(events: readonly GameEvent[], now: number): void {
    for (const event of events) {
      if (event.type === 'TAG' || event.type === 'DECOY_TAG' || event.type === 'DECOY_BONUS' || event.type === 'DAMAGE') {
        const { x, y } = this.targetPosition(event.target, now)
        const label = event.type === 'DECOY_TAG' ? ' DECOY!' : event.type === 'DECOY_BONUS' ? ' DISCIPLINE' : event.type === 'DAMAGE' ? ' HIT!' : ''
        this.popups.push({
          x,
          y,
          text: `${event.points > 0 ? '+' : ''}${event.points}${label}`,
          color: event.points < 0 ? RED : event.type === 'TAG' ? WHITE : CYAN,
          createdAt: now,
        })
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
    return {
      x: ((clientX - bounds.left) / bounds.width) * VIEW_WIDTH,
      y: ((clientY - bounds.top) / bounds.height) * VIEW_HEIGHT,
    }
  }

  targetAt(x: number, y: number, targets: readonly Target[], now: number): number | null {
    let closest: number | null = null
    let closestDistance = HIT_RADIUS
    for (const target of targets) {
      const position = this.targetPosition(target, now)
      const distance = Math.hypot(position.x - x, position.y - y)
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
    this.resize()

    const elapsed = Math.min(100, Math.max(0, now - this.previousNow))
    this.previousNow = now
    this.cameraOffset += (CAMERA_TARGET[view.stance] - this.cameraOffset) * (1 - Math.exp(-elapsed / 65))

    context.save()
    if (now < this.shakeUntil) {
      context.translate((Math.random() - 0.5) * this.shakeStrength, (Math.random() - 0.5) * this.shakeStrength)
    }
    this.drawRange()
    for (const target of engine.targets) this.drawTarget(target, view)
    this.drawPillar()
    context.restore()

    this.drawDamageFlash(now)
    if (engine.state === 'PLAYING') {
      this.drawThreatMarkers(view)
      this.drawHud(view)
    }
    this.drawPopups(now)
    if (engine.state === 'CALIBRATING') this.drawCalibrationPreview(view.video)
    if (engine.state === 'PLAYING') this.drawCrosshair(view)
  }

  private resize(): void {
    const width = Math.max(1, Math.round(this.canvas.clientWidth * window.devicePixelRatio))
    const height = Math.round((width * VIEW_HEIGHT) / VIEW_WIDTH)
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.context.setTransform(width / VIEW_WIDTH, 0, 0, height / VIEW_HEIGHT, 0, 0)
  }

  private shake(now: number, duration: number, strength: number): void {
    this.shakeUntil = now + duration
    this.shakeStrength = strength
  }

  private targetPosition(target: Target, now: number): { x: number; y: number } {
    return {
      x: LANE_X[target.lane] + target.offsetX * 40 + (target.slot === 0 ? -20 : 20) - this.cameraOffset * LANE_SHIFT,
      y: SLOT_Y[target.slot] + target.offsetY * 28 + Math.sin(now / 260 + target.id) * 5,
    }
  }

  private drawRange(): void {
    const { context } = this
    const shift = -this.cameraOffset * LANE_SHIFT

    const sky = context.createLinearGradient(0, 0, 0, VIEW_HEIGHT)
    sky.addColorStop(0, '#040b18')
    sky.addColorStop(0.55, '#0a1c36')
    sky.addColorStop(1, '#050d1b')
    context.fillStyle = sky
    context.fillRect(-20, -20, VIEW_WIDTH + 40, VIEW_HEIGHT + 40)

    for (const lane of ['LEFT', 'RIGHT'] as const) {
      const x = LANE_X[lane] + shift
      context.fillStyle = 'rgba(46, 230, 255, 0.04)'
      context.strokeStyle = 'rgba(46, 230, 255, 0.28)'
      context.lineWidth = 2
      context.beginPath()
      context.roundRect(x - 135, 100, 270, 300, 18)
      context.fill()
      context.stroke()
      this.text(`${lane} LANE`, x, 122, 13, 'rgba(46, 230, 255, 0.6)', 'center')
    }

    context.strokeStyle = 'rgba(46, 230, 255, 0.16)'
    context.lineWidth = 1
    context.beginPath()
    const horizon = 400
    const vanishingX = VIEW_WIDTH / 2 + shift * 0.4
    for (let index = -10; index <= 10; index += 1) {
      context.moveTo(vanishingX + index * 24, horizon)
      context.lineTo(vanishingX + index * 150 + shift, VIEW_HEIGHT + 20)
    }
    for (let y = horizon, gap = 8; y <= VIEW_HEIGHT; y += gap, gap *= 1.35) {
      context.moveTo(-20, y)
      context.lineTo(VIEW_WIDTH + 20, y)
    }
    context.stroke()
  }

  private drawPillar(): void {
    const { context } = this
    const x = VIEW_WIDTH / 2 - this.cameraOffset * PILLAR_SHIFT

    const face = context.createLinearGradient(x - 140, 0, x + 140, 0)
    face.addColorStop(0, '#0d2444')
    face.addColorStop(0.5, '#163660')
    face.addColorStop(1, '#0a1c36')
    context.fillStyle = face
    context.strokeStyle = CYAN
    context.lineWidth = 3
    context.beginPath()
    context.moveTo(x - 112, 96)
    context.lineTo(x + 112, 96)
    context.lineTo(x + 140, 130)
    context.lineTo(x + 140, VIEW_HEIGHT + 20)
    context.lineTo(x - 140, VIEW_HEIGHT + 20)
    context.lineTo(x - 140, 130)
    context.closePath()
    context.fill()
    context.stroke()

    context.strokeStyle = 'rgba(46, 230, 255, 0.35)'
    context.lineWidth = 2
    context.beginPath()
    for (const y of [170, 250, 420]) {
      context.moveTo(x - 110, y)
      context.lineTo(x - 40, y)
      context.lineTo(x - 20, y + 20)
      context.lineTo(x + 110, y + 20)
    }
    context.stroke()
    this.text('COVER', x, 345, 26, 'rgba(238, 250, 255, 0.5)', 'center')
  }

  private drawTarget(target: Target, { now, stance }: RenderView): void {
    const { context } = this
    const { x, y } = this.targetPosition(target, now)
    const charge = Math.min(1, Math.max(0, (now - target.spawnedAt) / (target.expiresAt - target.spawnedAt)))

    context.save()
    context.translate(x, y)
    context.globalAlpha = stance === target.lane ? 1 : 0.65

    if (target.kind === 'DECOY') this.drawDecoy(now)
    else this.drawHostile(charge)

    context.restore()
  }

  private drawHostile(charge: number): void {
    const { context } = this
    const color = charge > 0.65 ? RED : AMBER

    context.fillStyle = '#2a1620'
    context.strokeStyle = color
    context.lineWidth = 3
    context.beginPath()
    context.moveTo(-34, -8)
    context.lineTo(-16, -22)
    context.lineTo(16, -22)
    context.lineTo(34, -8)
    context.lineTo(18, 20)
    context.lineTo(-18, 20)
    context.closePath()
    context.fill()
    context.stroke()

    context.beginPath()
    context.moveTo(-48, -20)
    context.lineTo(-22, -20)
    context.moveTo(22, -20)
    context.lineTo(48, -20)
    context.stroke()

    context.fillStyle = color
    context.beginPath()
    context.arc(0, -1, 6 + charge * 5, 0, Math.PI * 2)
    context.fill()

    // Ring closes in on the drone while the arc fills up: full circle means it fires.
    context.lineWidth = 2
    context.beginPath()
    context.arc(0, 0, 76 - charge * 32, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = 6
    context.beginPath()
    context.arc(0, 0, 76 - charge * 32, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2)
    context.stroke()
  }

  private drawDecoy(now: number): void {
    const { context } = this

    context.fillStyle = 'rgba(46, 230, 255, 0.18)'
    context.strokeStyle = CYAN
    context.lineWidth = 3
    context.beginPath()
    context.moveTo(0, -38)
    context.lineTo(28, 0)
    context.lineTo(0, 38)
    context.lineTo(-28, 0)
    context.closePath()
    context.fill()
    context.stroke()

    context.setLineDash([9, 7])
    context.lineDashOffset = -now / 40
    context.lineWidth = 2
    context.beginPath()
    context.ellipse(0, 0, 48, 18, 0, 0, Math.PI * 2)
    context.stroke()
    context.setLineDash([])

    this.text('DECOY', 0, 54, 12, CYAN, 'center')
  }

  /** Edge arrows keep threats readable even when cover hides them. */
  private drawThreatMarkers({ engine, stance, now }: RenderView): void {
    const { context } = this
    for (const target of engine.targets) {
      if (target.kind !== 'HOSTILE' || target.lane === stance) continue

      const charge = Math.min(1, (now - target.spawnedAt) / (target.expiresAt - target.spawnedAt))
      const direction = target.lane === 'LEFT' ? -1 : 1
      const x = VIEW_WIDTH / 2 + direction * (VIEW_WIDTH / 2 - 30)
      const y = SLOT_Y[target.slot]

      context.fillStyle = charge > 0.65 ? RED : AMBER
      context.strokeStyle = context.fillStyle
      context.beginPath()
      context.moveTo(x + direction * 12, y)
      context.lineTo(x - direction * 8, y - 12)
      context.lineTo(x - direction * 8, y + 12)
      context.closePath()
      context.fill()
      context.lineWidth = 3
      context.beginPath()
      context.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2)
      context.stroke()
    }
  }

  private drawHud({ engine, stance, video }: RenderView): void {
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

    this.panel(VIEW_WIDTH / 2 - 110, 478, 220, 46)
    const badge = stance === 'CENTER' ? '■ IN COVER' : stance === 'LEFT' ? '◀ PEEK LEFT' : 'PEEK RIGHT ▶'
    this.text(badge, VIEW_WIDTH / 2, 508, 20, stance === 'CENTER' ? CYAN : AMBER, 'center')

    this.panel(14, 372, 200, 154)
    if (video) {
      this.drawMirrored(video, 22, 380, 184, 112)
    } else {
      this.text('KEYBOARD MODE', 114, 434, 14, WHITE, 'center')
      this.text('Camera off', 114, 454, 12, MUTED, 'center')
    }
    this.text('◈ Camera stays on this device', 114, 513, 11, CYAN, 'center')

    context.globalAlpha = 0.8
    this.text('A / D lean · click to tag · M mute · Esc menu', VIEW_WIDTH - 16, 524, 12, MUTED, 'right')
    context.globalAlpha = 1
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

  private drawDamageFlash(now: number): void {
    const strength = 1 - (now - this.damagedAt) / 450
    if (strength <= 0) return

    this.context.fillStyle = `rgba(255, 40, 60, ${0.42 * strength})`
    this.context.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT)
  }

  private drawPopups(now: number): void {
    this.popups = this.popups.filter(({ createdAt }) => now - createdAt < POPUP_MS)
    for (const popup of this.popups) {
      const age = Math.max(0, now - popup.createdAt) / POPUP_MS
      this.context.globalAlpha = 1 - age * age
      this.text(popup.text, popup.x, popup.y - 40 - age * 45, 24, popup.color, 'center')
    }
    this.context.globalAlpha = 1
  }

  private drawCrosshair({ pointer, stance }: RenderView): void {
    if (!pointer) return

    const { context } = this
    const { x, y } = pointer
    context.strokeStyle = stance === 'CENTER' ? MUTED : WHITE
    context.lineWidth = 2
    context.beginPath()
    context.arc(x, y, 11, 0, Math.PI * 2)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      context.moveTo(x + dx * 6, y + dy * 6)
      context.lineTo(x + dx * 19, y + dy * 19)
    }
    context.stroke()
  }

  private panel(x: number, y: number, width: number, height: number): void {
    const { context } = this
    context.fillStyle = 'rgba(4, 12, 26, 0.82)'
    context.strokeStyle = 'rgba(46, 230, 255, 0.35)'
    context.lineWidth = 1.5
    context.beginPath()
    context.roundRect(x, y, width, height, 10)
    context.fill()
    context.stroke()
  }

  private text(value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left'): void {
    const { context } = this
    context.font = `700 ${size}px ${FONT}`
    context.fillStyle = color
    context.textAlign = align
    context.fillText(value, x, y)
  }
}
