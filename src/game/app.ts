import './game.css'
import { LeanCalibrator, LeanStateMachine, type CalibrationStep, type LeanState } from '../vision/leanMath'
import { LeanTracker, type LeanTrackerFrame } from '../vision/leanTracker'
import { GameAudio } from './audio'
import { GameEngine, type GameEvent, type RoundMetrics } from './gameEngine'
import { GameRenderer } from './renderer'

type ControlMode = 'webcam' | 'keyboard'

const CALIBRATION_MS = 5000
/** Samples taken while the player is still moving into a pose are ignored. */
const POSE_SETTLE_MS = 600
const CALIBRATION_STEPS: readonly { step: CalibrationStep; label: string }[] = [
  { step: 'center', label: 'Hold Center' },
  { step: 'left', label: '◀ Lean Left' },
  { step: 'right', label: 'Lean Right ▶' },
]
const KEY_STANCES: Record<string, LeanState> = { a: 'LEFT', arrowleft: 'LEFT', d: 'RIGHT', arrowright: 'RIGHT' }

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main class="stage">
    <canvas id="game-canvas" aria-label="Lean and Clear tactical range"></canvas>
    <video id="game-video" autoplay muted playsinline aria-hidden="true"></video>

    <div class="stage-actions">
      <button id="mute-button" type="button" aria-pressed="false">🔊 Sound on</button>
      <button id="menu-button" type="button" hidden>Menu</button>
    </div>

    <section id="start-screen" class="screen">
      <p class="eyebrow">45-SECOND TACTICAL RANGE</p>
      <h1>LEAN <span>&amp;</span> CLEAR</h1>
      <p>Lean out of cover, click the amber drones before they fire, then get back. Leave the cyan decoys alone.</p>
      <div class="actions">
        <button id="webcam-button" class="primary" type="button">Start with Webcam (5s Calibration)</button>
        <button id="keyboard-button" type="button">Play with Keyboard (A/D)</button>
      </div>
      <p id="start-message" class="message" role="alert"></p>
      <p class="privacy">◈ Camera stays on this device — never saved</p>
    </section>

    <section id="calibration-screen" class="screen screen-calibration" hidden>
      <p class="eyebrow">CALIBRATION</p>
      <h2 id="calibration-label" aria-live="assertive">Starting camera…</h2>
      <div class="progress"><span id="calibration-progress"></span></div>
    </section>

    <section id="results-screen" class="screen" hidden>
      <p class="eyebrow">ROUND COMPLETE</p>
      <h2>Score Card</h2>
      <dl class="score-card">
        <div class="score-main"><dt>Score</dt><dd id="result-score"></dd></div>
        <div><dt>Accuracy</dt><dd id="result-accuracy"></dd></div>
        <div><dt>Exposure</dt><dd id="result-exposure"></dd></div>
        <div><dt>Left reaction</dt><dd id="result-left"></dd></div>
        <div><dt>Right reaction</dt><dd id="result-right"></dd></div>
      </dl>
      <p id="result-details" class="details"></p>
      <div class="actions">
        <button id="again-button" class="primary" type="button">Play Again</button>
        <button id="results-menu-button" type="button">Main Menu</button>
      </div>
    </section>
  </main>
`

const element = <T extends HTMLElement>(id: string): T => document.querySelector<T>(`#${id}`)!

const canvas = element<HTMLCanvasElement>('game-canvas')
const video = element<HTMLVideoElement>('game-video')
const startScreen = element('start-screen')
const calibrationScreen = element('calibration-screen')
const resultsScreen = element('results-screen')
const startMessage = element('start-message')
const calibrationLabel = element('calibration-label')
const calibrationProgress = element('calibration-progress')
const webcamButton = element<HTMLButtonElement>('webcam-button')
const muteButton = element<HTMLButtonElement>('mute-button')
const menuButton = element<HTMLButtonElement>('menu-button')

const engine = new GameEngine()
const renderer = new GameRenderer(canvas)
const audio = new GameAudio()
const tracker = new LeanTracker()
const calibrator = new LeanCalibrator()
const leanMachine = new LeanStateMachine()

let mode: ControlMode = 'keyboard'
let session = 0
let calibrationStartedAt: number | null = null
let leanStance: LeanState = 'CENTER'
let stance: LeanState = 'CENTER'
let heldKeys: string[] = []
let pointer: { x: number; y: number } | null = null

function showScreen(screen: HTMLElement | null): void {
  for (const candidate of [startScreen, calibrationScreen, resultsScreen]) candidate.hidden = candidate !== screen
  menuButton.hidden = screen === startScreen
  canvas.classList.toggle('is-playing', screen === null)
}

/** Held keys override the webcam so the keyboard fallback always works. */
function currentStance(): LeanState {
  const key = heldKeys.at(-1)
  if (key) return KEY_STANCES[key]
  return mode === 'webcam' ? leanStance : 'CENTER'
}

function handleEvents(events: readonly GameEvent[], now: number): void {
  renderer.react(events, now)
  for (const event of events) {
    if (event.type === 'SPAWN') audio.spawn(event.target.lane)
    else if (event.type === 'TAG') audio.tag(event.streak)
    else if (event.type === 'DECOY_TAG') audio.decoy()
    else if (event.type === 'DAMAGE') audio.damage()
    else if (event.type === 'ROUND_END') showResults(event.metrics)
  }
}

function applyStance(): void {
  const next = currentStance()
  if (next === stance) return

  stance = next
  if (engine.state !== 'PLAYING') return

  const now = performance.now()
  audio.lean(next === 'CENTER' ? null : next)
  handleEvents(engine.setStance(next, now), now)
}

function startRound(): void {
  const now = performance.now()
  renderer.reset()
  engine.startRound(now)
  stance = currentStance()
  engine.setStance(stance, now)
  showScreen(null)
}

function showResults(metrics: RoundMetrics): void {
  const percent = (value: number): string => `${Math.round(value)}%`
  const milliseconds = (value: number | null): string => (value === null ? '—' : `${Math.round(value)} ms`)

  element('result-score').textContent = String(metrics.score)
  element('result-accuracy').textContent = percent(metrics.accuracyPercent)
  element('result-exposure').textContent = percent(metrics.exposurePercent)
  element('result-left').textContent = milliseconds(metrics.avgReactionLeftMs)
  element('result-right').textContent = milliseconds(metrics.avgReactionRightMs)
  element('result-details').textContent =
    `Hits ${metrics.hits} · Misses ${metrics.misses} · Decoys clicked ${metrics.decoysTriggered} · Hits taken ${metrics.hitsTaken} · Best streak ${metrics.bestStreak}`
  showScreen(resultsScreen)
  audio.fanfare()
}

function showMenu(message = ''): void {
  session += 1
  tracker.stop()
  engine.reset()
  renderer.reset()
  calibrationStartedAt = null
  leanStance = 'CENTER'
  stance = currentStance()
  startMessage.textContent = message
  showScreen(startScreen)
}

function updateCalibration(now: number): void {
  if (engine.state !== 'CALIBRATING' || calibrationStartedAt === null) return

  const progress = Math.min(1, (now - calibrationStartedAt) / CALIBRATION_MS)
  const stage = CALIBRATION_STEPS[Math.min(CALIBRATION_STEPS.length - 1, Math.floor(progress * CALIBRATION_STEPS.length))]
  calibrationLabel.textContent = stage.label
  calibrationProgress.style.width = `${progress * 100}%`
  if (progress < 1) return

  try {
    const thresholds = calibrator.getThresholds()
    if (!thresholds) throw new Error('No face was tracked for all three poses.')
    leanMachine.setThresholds(thresholds)
    leanStance = 'CENTER'
    startRound()
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Calibration failed.'
    showMenu(`${reason} Try calibration again, or play with the keyboard.`)
  }
}

function handleFrame(frame: LeanTrackerFrame): void {
  const now = performance.now()

  if (engine.state === 'CALIBRATING') {
    calibrationStartedAt ??= now
    const stepDuration = CALIBRATION_MS / CALIBRATION_STEPS.length
    const elapsed = now - calibrationStartedAt
    const stage = CALIBRATION_STEPS[Math.floor(elapsed / stepDuration)]
    if (stage && frame.position !== null && elapsed % stepDuration >= POSE_SETTLE_MS) {
      calibrator.recordSample(stage.step, frame.position)
    }
    return
  }

  if (frame.position === null) {
    leanMachine.reset()
    leanStance = 'CENTER'
  } else {
    leanStance = leanMachine.update(frame.position)
  }
  applyStance()
}

async function startWithWebcam(): Promise<void> {
  audio.unlock()
  const request = ++session
  mode = 'webcam'
  calibrator.reset()
  calibrationStartedAt = null
  engine.beginCalibration()
  calibrationLabel.textContent = 'Starting camera…'
  calibrationProgress.style.width = '0%'
  startMessage.textContent = ''
  webcamButton.disabled = true
  showScreen(calibrationScreen)

  try {
    await tracker.start(video, handleFrame)
    // The player left for the menu while the camera was still starting.
    if (request !== session) tracker.stop()
  } catch (error) {
    if (request !== session) return
    const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
    showMenu(`${denied ? 'Camera permission denied.' : 'Camera unavailable.'} Play with the keyboard instead.`)
  } finally {
    webcamButton.disabled = false
  }
}

function startWithKeyboard(): void {
  audio.unlock()
  session += 1
  tracker.stop()
  mode = 'keyboard'
  startRound()
}

function toggleMute(): void {
  const muted = audio.toggleMute()
  muteButton.textContent = muted ? '🔇 Muted' : '🔊 Sound on'
  muteButton.setAttribute('aria-pressed', String(muted))
}

function releaseKeys(): void {
  heldKeys = []
  applyStance()
}

webcamButton.addEventListener('click', () => void startWithWebcam())
element('keyboard-button').addEventListener('click', startWithKeyboard)
element('again-button').addEventListener('click', () => {
  audio.unlock()
  startRound()
})
element('results-menu-button').addEventListener('click', () => showMenu())
menuButton.addEventListener('click', () => showMenu())
muteButton.addEventListener('click', () => {
  toggleMute()
  muteButton.blur()
})

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  if (event.ctrlKey || event.metaKey || event.altKey) return

  if (key in KEY_STANCES) {
    event.preventDefault()
    if (heldKeys.includes(key)) return
    heldKeys.push(key)
    applyStance()
  } else if (key === 'm' && !event.repeat) {
    toggleMute()
  } else if (key === 'escape') {
    showMenu()
  }
})

window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase()
  if (!(key in KEY_STANCES)) return
  heldKeys = heldKeys.filter((held) => held !== key)
  applyStance()
})

window.addEventListener('blur', releaseKeys)
window.addEventListener('beforeunload', () => tracker.stop())

canvas.addEventListener('pointermove', (event) => {
  pointer = renderer.toView(event.clientX, event.clientY)
})
canvas.addEventListener('pointerleave', () => {
  pointer = null
})
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || engine.state !== 'PLAYING') return
  event.preventDefault()
  pointer = renderer.toView(event.clientX, event.clientY)
  const now = performance.now()
  handleEvents(engine.update(now), now)
  handleEvents(engine.shoot(renderer.targetAt(pointer.x, pointer.y, engine.targets, now), now), now)
})

function frame(): void {
  const now = performance.now()
  updateCalibration(now)
  handleEvents(engine.update(now), now)
  renderer.draw({ now, engine, stance, video: mode === 'webcam' ? video : null, pointer })
  requestAnimationFrame(frame)
}

showScreen(startScreen)
requestAnimationFrame(frame)
