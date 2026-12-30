import type { LeanState } from '../vision/leanMath'
import type { Lane, TargetKind } from './gameEngine'

export type ReplayEventType = 'CLICK' | 'TAG' | 'JIGGLE' | 'MISS' | 'DECOY'

export interface ReplayTarget {
  readonly id: number
  readonly lane: Lane
  readonly kind: TargetKind
  readonly slot: number
  readonly charge: number
}

export interface ReplayClick {
  readonly tMs: number
  readonly type: ReplayEventType
  readonly x: number
  readonly y: number
}

/** Numeric, short-lived gameplay telemetry only; it has no video or image fields. */
export interface ReplayFrame {
  readonly tMs: number
  readonly leanPos: number
  readonly stance: LeanState
  readonly activeTargets: readonly ReplayTarget[]
  readonly clickEvents: readonly ReplayClick[]
  readonly score: number
}

export const REPLAY_WINDOW_MS = 5000
export const REPLAY_SLOWMO = 0.8
const SAMPLE_INTERVAL_MS = 100

export class ReplayRecorder {
  private startedAt = 0
  private lastSampleAt = -Infinity
  private frames: ReplayFrame[] = []
  private pendingClicks: ReplayClick[] = []
  private recording = false

  start(now: number): void {
    this.startedAt = now
    this.lastSampleAt = -Infinity
    this.frames = []
    this.pendingClicks = []
    this.recording = true
  }

  addEvent(type: ReplayEventType, now: number, x = 0.5, y = 0.5): void {
    if (!this.recording) return
    this.pendingClicks.push({
      tMs: Math.max(0, now - this.startedAt),
      type,
      x: clamp(x, 0, 1),
      y: clamp(y, 0, 1),
    })
  }

  sample(input: Omit<ReplayFrame, 'tMs' | 'clickEvents'> & { readonly now: number }): void {
    if (!this.recording) return
    const tMs = Math.max(0, input.now - this.startedAt)
    if (tMs - this.lastSampleAt < SAMPLE_INTERVAL_MS && this.pendingClicks.length === 0) return
    this.frames.push({
      tMs,
      leanPos: clamp(input.leanPos, -1, 1),
      stance: input.stance,
      activeTargets: input.activeTargets.map((target) => ({ ...target, charge: clamp(target.charge, 0, 1) })),
      clickEvents: this.pendingClicks.splice(0),
      score: Math.max(0, Math.round(input.score)),
    })
    this.lastSampleAt = tMs
  }

  finish(input: Omit<ReplayFrame, 'tMs' | 'clickEvents'> & { readonly now: number }): readonly ReplayFrame[] {
    this.sample(input)
    this.recording = false
    const highlight = selectHighlight(this.frames)
    this.frames = []
    this.pendingClicks = []
    return highlight
  }

  reset(): void {
    this.recording = false
    this.pendingClicks = []
    this.frames = []
    this.lastSampleAt = -Infinity
  }
}

/** Chooses the five-second span with the most tags/jiggles, or the final span if none occurred. */
export function selectHighlight(frames: readonly ReplayFrame[], windowMs = REPLAY_WINDOW_MS): readonly ReplayFrame[] {
  if (frames.length === 0) return []
  const end = frames[frames.length - 1].tMs
  const fallbackStart = Math.max(0, end - windowMs)
  let bestStart = fallbackStart
  let bestIntensity = 0
  for (const candidate of frames) {
    const start = candidate.tMs
    if (start + windowMs > end) continue
    const intensity = frames.reduce((sum, frame) => sum + frame.clickEvents.filter((click) =>
      click.tMs >= start && click.tMs <= start + windowMs && (click.type === 'TAG' || click.type === 'JIGGLE'),
    ).length, 0)
    if (intensity > bestIntensity) {
      bestIntensity = intensity
      bestStart = start
    }
  }
  const selected = frames.filter((frame) => frame.tMs >= bestStart && frame.tMs <= bestStart + windowMs)
  return selected.length > 0 ? selected : frames.slice(-1)
}

export function replayTime(elapsedMs: number, windowMs = REPLAY_WINDOW_MS, speed = REPLAY_SLOWMO): number {
  if (windowMs <= 0 || speed <= 0) return 0
  return ((Math.max(0, elapsedMs) * speed) % windowMs)
}

/** Draws a compact, looping telemetry-only range replay into a fixed-size mini canvas. */
export function drawReplay(canvas: HTMLCanvasElement, frames: readonly ReplayFrame[], elapsedMs: number): void {
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.width
  const height = canvas.height
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#070d1a'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = 'rgba(0,174,239,.28)'
  context.lineWidth = 1
  for (let x = 0; x <= width; x += width / 8) {
    context.beginPath()
    context.moveTo(x, 0)
    context.lineTo(width / 2 + (x - width / 2) * 0.35, height)
    context.stroke()
  }
  context.fillStyle = 'rgba(12,31,57,.8)'
  context.fillRect(0, height * 0.69, width, height * 0.31)
  context.fillStyle = 'rgba(0,174,239,.18)'
  context.fillRect(width * 0.46, height * 0.27, width * 0.08, height * 0.55)

  if (frames.length === 0) {
    context.fillStyle = '#7f9bb5'
    context.font = 'bold 16px system-ui, sans-serif'
    context.textAlign = 'center'
    context.fillText('NO TELEMETRY CAPTURED', width / 2, height / 2)
    return
  }

  const duration = Math.max(1, frames[frames.length - 1].tMs - frames[0].tMs)
  const localTime = frames[0].tMs + replayTime(elapsedMs, duration)
  let frame = frames[0]
  for (const candidate of frames) {
    if (candidate.tMs > localTime) break
    frame = candidate
  }
  const targetX = (lane: Lane): number => lane === 'LEFT' ? width * 0.25 : width * 0.75
  for (const target of frame.activeTargets) {
    const x = targetX(target.lane)
    const y = height * (target.slot === 0 ? 0.34 : 0.5)
    context.save()
    context.translate(x, y)
    context.rotate(target.kind === 'DECOY' ? Math.PI / 4 : 0)
    context.fillStyle = target.kind === 'DECOY' ? 'rgba(0,174,239,.18)' : 'rgba(255,77,94,.8)'
    context.strokeStyle = target.kind === 'DECOY' ? '#00aeef' : '#ffb238'
    context.lineWidth = 3
    context.fillRect(-13, -13, 26, 26)
    context.strokeRect(-13, -13, 26, 26)
    context.restore()
  }

  const centerX = width / 2
  const arcY = height * 0.88
  context.strokeStyle = '#35516b'
  context.lineWidth = 9
  context.beginPath()
  context.arc(centerX, arcY, width * 0.19, Math.PI, Math.PI * 2)
  context.stroke()
  context.strokeStyle = frame.stance === 'CENTER' ? '#00aeef' : '#ffd166'
  context.beginPath()
  const stanceAngle = Math.PI + ((frame.leanPos + 1) / 2) * Math.PI
  context.arc(centerX, arcY, width * 0.19, stanceAngle - 0.08, stanceAngle + 0.08)
  context.stroke()

  const clicks = frames.flatMap((item) => item.clickEvents).filter((click) => click.tMs <= localTime && localTime - click.tMs < 700)
  if (clicks.length > 1) {
    context.globalAlpha = 0.42
    context.strokeStyle = '#00aeef'
    context.lineWidth = 2
    context.beginPath()
    clicks.forEach((click, index) => {
      const x = click.x * width
      const y = click.y * height
      if (index === 0) context.moveTo(x, y)
      else context.lineTo(x, y)
    })
    context.stroke()
  }
  for (const [index, click] of clicks.entries()) {
    const age = localTime - click.tMs
    const x = click.x * width
    const y = click.y * height
    context.globalAlpha = Math.max(0.12, 1 - age / 700)
    context.strokeStyle = click.type === 'TAG' ? '#eefaff' : click.type === 'JIGGLE' ? '#ffd166' : click.type === 'MISS' || click.type === 'DECOY' ? '#ff4d5e' : '#00aeef'
    context.lineWidth = index === clicks.length - 1 ? 2 : 1
    context.beginPath()
    context.arc(x, y, 4 + age / 100, 0, Math.PI * 2)
    context.stroke()
    if (click.type === 'TAG') {
      for (let shard = 0; shard < 6; shard += 1) {
        const angle = shard * Math.PI / 3
        context.fillStyle = '#ffd166'
        context.fillRect(x + Math.cos(angle) * (8 + age / 35), y + Math.sin(angle) * (8 + age / 35), 2, 2)
      }
    }
  }
  context.globalAlpha = 1
  context.fillStyle = '#00aeef'
  context.font = 'bold 13px system-ui, sans-serif'
  context.textAlign = 'right'
  context.fillText(`SCORE ${frame.score}`, width - 12, 22)
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min
}