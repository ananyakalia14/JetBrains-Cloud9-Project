import type { RankGrade } from './gameEngine'

export interface ScoreCardData {
  readonly initials: string
  readonly grade: RankGrade
  readonly archetype: string
  readonly score: number
  readonly avgReactionLeftMs: number | null
  readonly avgReactionRightMs: number | null
  readonly accuracyPercent: number
  readonly exposurePercent: number
  readonly jiggleBonuses: number
  readonly coachInsight: string
}

export interface ScoreCardModel extends ScoreCardData {
  readonly displayInitials: string
  readonly reactionLeft: string
  readonly reactionRight: string
  readonly accuracy: string
  readonly exposure: string
}

export function scoreCardModel(data: ScoreCardData): ScoreCardModel {
  const cleanInitials = data.initials.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)
  const reaction = (value: number | null): string => value === null ? '—' : `${Math.round(value)} ms`
  return {
    ...data,
    displayInitials: cleanInitials || 'AAA',
    reactionLeft: reaction(data.avgReactionLeftMs),
    reactionRight: reaction(data.avgReactionRightMs),
    accuracy: `${Math.round(data.accuracyPercent)}%`,
    exposure: `${Math.round(data.exposurePercent)}%`,
  }
}

/** Creates a detached 1080×1350 social card and downloads it without network access. */
export async function downloadScoreCard(data: ScoreCardData): Promise<void> {
  const model = scoreCardModel(data)
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1350
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not supported in this browser.')

  const gradient = context.createLinearGradient(0, 0, 1080, 1350)
  gradient.addColorStop(0, '#07101f')
  gradient.addColorStop(0.55, '#0b1c34')
  gradient.addColorStop(1, '#050914')
  context.fillStyle = gradient
  context.fillRect(0, 0, 1080, 1350)
  context.strokeStyle = '#00aeef'
  context.lineWidth = 5
  context.strokeRect(28, 28, 1024, 1294)
  context.strokeStyle = 'rgba(0,174,239,.26)'
  context.lineWidth = 1
  for (let index = 0; index < 11; index += 1) {
    const y = 470 + index * 75
    context.beginPath()
    context.moveTo(40, y)
    context.lineTo(1040, y + 20)
    context.stroke()
  }

  context.textAlign = 'left'
  context.fillStyle = '#00aeef'
  context.font = '800 25px system-ui, sans-serif'
  context.fillText('CLOUD9 × JETBRAINS  ·  EVENT MINI GAME', 76, 100)
  context.fillStyle = '#eefaff'
  context.font = '900 64px system-ui, sans-serif'
  context.fillText('LEAN & CLEAR', 76, 185)
  context.fillStyle = '#7f9bb5'
  context.font = '700 19px system-ui, sans-serif'
  context.fillText('TACTICAL RANGE  /  PLAYER CARD', 78, 225)

  context.fillStyle = '#0c2340'
  context.strokeStyle = 'rgba(0,174,239,.62)'
  context.lineWidth = 2
  context.beginPath()
  context.roundRect(76, 275, 928, 230, 22)
  context.fill()
  context.stroke()
  context.fillStyle = '#00aeef'
  context.font = '900 112px ui-monospace, Consolas, monospace'
  context.fillText(model.displayInitials, 112, 425)
  context.textAlign = 'right'
  context.fillStyle = model.grade === 'S' ? '#ffd166' : '#eefaff'
  context.font = '900 132px system-ui, sans-serif'
  context.fillText(model.grade, 960, 420)
  context.textAlign = 'left'
  context.fillStyle = '#ffd166'
  context.font = '800 26px system-ui, sans-serif'
  context.fillText(model.archetype, 112, 470)

  context.fillStyle = '#7f9bb5'
  context.font = '700 20px system-ui, sans-serif'
  context.fillText('FINAL SCORE', 78, 585)
  context.fillStyle = '#eefaff'
  context.font = '900 90px system-ui, sans-serif'
  context.fillText(String(model.score), 76, 680)

  const metrics = [
    ['LEFT REACTION', model.reactionLeft],
    ['RIGHT REACTION', model.reactionRight],
    ['ACCURACY', model.accuracy],
    ['EXPOSURE', model.exposure],
    ['JIGGLE RETURNS', String(model.jiggleBonuses)],
  ] as const
  metrics.forEach(([label, value], index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = column === 0 ? 78 : 562
    const y = 765 + row * 112
    context.fillStyle = 'rgba(7,13,26,.76)'
    context.fillRect(x - 10, y - 34, 440, 82)
    context.fillStyle = '#7f9bb5'
    context.font = '700 17px system-ui, sans-serif'
    context.fillText(label, x, y - 8)
    context.fillStyle = '#00aeef'
    context.font = '800 30px system-ui, sans-serif'
    context.fillText(value, x, y + 27)
  })

  context.fillStyle = '#ffd166'
  context.font = '800 17px system-ui, sans-serif'
  context.fillText('POST-ROUND COACH', 78, 1125)
  context.fillStyle = '#eefaff'
  context.font = '600 23px system-ui, sans-serif'
  drawWrappedText(context, model.coachInsight, 78, 1165, 920, 35)
  context.fillStyle = '#7f9bb5'
  context.font = '600 15px system-ui, sans-serif'
  context.fillText('TELEMETRY ONLY  ·  NO CAMERA IMAGE  ·  PLAY OFFLINE', 78, 1280)

  const blob = await canvasBlob(canvas)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${model.displayInitials.toLowerCase()}-lean-and-clear-score-card.png`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not render the PNG score card.')), 'image/png')
  })
}

function drawWrappedText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): void {
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (context.measureText(next).width > maxWidth && line) {
      context.fillText(line, x, y)
      line = word
      y += lineHeight
    } else line = next
  }
  if (line) context.fillText(line, x, y)
}