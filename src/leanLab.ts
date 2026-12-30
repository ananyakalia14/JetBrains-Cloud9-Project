import './style.css'
import { EmaSmoother, LeanCalibrator, LeanStateMachine, type CalibrationStep, type LeanState } from './vision/leanMath'
import { LeanTracker, type LeanTrackerFrame } from './vision/leanTracker'

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <a class="brand" href="#" aria-label="Lean and Clear home">
        <span class="brand-mark">L<span>/</span>C</span>
        <span class="brand-name">LEAN<span>&amp;</span>CLEAR<small>LEAN DETECTION LAB</small></span>
      </a>
      <div class="topbar-meta">
        <span class="build-tag"><span class="live-dot"></span> LOCAL PROTOTYPE <b>01</b></span>
        <span class="privacy-pill"><span aria-hidden="true">◈</span> Camera stays on this device — never saved</span>
      </div>
    </header>

    <main>
      <section class="intro-row">
        <div>
          <p class="eyebrow">VISION SYSTEMS <span>/</span> CALIBRATION HARNESS</p>
          <h1>Find your <em>lean.</em></h1>
          <p class="intro-copy">Tune a responsive head-lean signal in your space. No cloud. No footage saved.</p>
        </div>
        <button id="camera-toggle" class="button button-secondary" type="button">
          <span class="button-icon" aria-hidden="true">◉</span> Enable camera
        </button>
      </section>

      <div class="workspace">
        <section class="panel camera-panel" aria-labelledby="camera-heading">
          <div class="panel-heading">
            <div><p class="eyebrow">01 / INPUT</p><h2 id="camera-heading">Live camera</h2></div>
            <span id="camera-status" class="status-chip">CAMERA OFF</span>
          </div>
          <div class="camera-frame">
            <video id="camera" autoplay muted playsinline aria-label="Mirrored live camera preview"></video>
            <div class="camera-grid" aria-hidden="true"></div>
            <div id="preview-placeholder" class="preview-placeholder">
              <span class="placeholder-icon">⌁</span>
              <strong>CAMERA FEED STANDBY</strong>
              <span>Connect a camera or use keyboard controls</span>
            </div>
            <div class="camera-overlay-top"><span class="rec-indicator"><i></i> LIVE INPUT</span><span>LOCAL / 30 FPS TARGET</span></div>
            <div class="face-lock"><span aria-hidden="true">⌖</span><span id="face-status">NO FACE LOCK</span></div>
            <span class="frame-corner frame-corner-tl"></span><span class="frame-corner frame-corner-tr"></span>
            <span class="frame-corner frame-corner-bl"></span><span class="frame-corner frame-corner-br"></span>
          </div>
          <div class="camera-stats">
            <div><span class="stat-label">TRACKED FACES</span><strong id="face-count">0</strong></div>
            <div><span class="stat-label">DETECTION FPS</span><strong><span id="fps-value">--</span><small> FPS</small></strong></div>
            <div class="privacy-note"><span aria-hidden="true">◈</span><span>Camera stays on this device<br><small>Never recorded or uploaded</small></span></div>
          </div>
        </section>

        <section class="panel signal-panel" aria-labelledby="signal-heading">
          <div class="panel-heading">
            <div><p class="eyebrow">02 / SIGNAL</p><h2 id="signal-heading">Lean state</h2></div>
            <span id="calibration-chip" class="status-chip status-muted">NOT CALIBRATED</span>
          </div>
          <div id="state-display" class="state-display" data-state="CENTER" aria-live="polite">
            <span class="state-caption">CURRENT DIRECTION</span>
            <strong id="lean-state">CENTER</strong>
            <span id="state-detail" class="state-detail">Hold steady to begin</span>
          </div>
          <div class="meter-block">
            <div class="meter-labels"><span>← LEFT</span><span>HEAD POSITION</span><span>RIGHT →</span></div>
            <div class="position-meter" role="img" aria-label="Smoothed head position from left to right">
              <span class="meter-center"></span><span id="position-marker" class="position-marker"></span>
            </div>
            <div class="meter-readout"><span>SMOOTHED X</span><strong id="position-value">--</strong></div>
          </div>
          <div class="calibration-box">
            <div class="calibration-heading"><div><p class="eyebrow">03 / CALIBRATION</p><strong id="calibration-prompt">Three poses · five seconds total</strong></div><span id="calibration-step-count">READY</span></div>
            <div class="progress-track"><span id="calibration-progress"></span></div>
            <div id="calibration-instruction" class="calibration-instruction">Connect a camera, then hold each pose as prompted.</div>
            <button id="calibrate-button" class="button button-primary" type="button" disabled>Start 5-second calibration <span aria-hidden="true">↗</span></button>
          </div>
        </section>
      </div>

      <section class="bottom-row">
        <div class="panel control-panel">
          <div class="control-copy"><p class="eyebrow">BACKUP CONTROL</p><strong>Keyboard mode</strong><span>A / D or ← / → always work</span></div>
          <label class="toggle-control" for="keyboard-toggle">
            <span>Test Keyboard Mode (A/D)</span><input id="keyboard-toggle" type="checkbox"><i aria-hidden="true"></i>
          </label>
          <span id="keyboard-status" class="keyboard-status">KEYS READY</span>
        </div>
        <div class="panel counter-panel">
          <div class="control-copy"><p class="eyebrow">LIGHT TEST LOG</p><strong>20-lean check</strong><span>Log each response manually</span></div>
          <div class="counter-totals"><span><b id="pass-count">0</b> PASS</span><span><b id="fail-count">0</b> FAIL</span></div>
          <div class="counter-actions"><button id="pass-button" class="button button-pass" type="button">+ Pass</button><button id="fail-button" class="button button-fail" type="button">+ Fail</button></div>
        </div>
      </section>
      <footer class="footer"><span>LEAN &amp; CLEAR <b>·</b> OFFLINE-FIRST VISION PROTOTYPE</span><span>NO VIDEO STORAGE <i></i> LOCAL PROCESSING ONLY</span></footer>
    </main>
  </div>
`

const tracker = new LeanTracker()
const calibrator = new LeanCalibrator()
const stateMachine = new LeanStateMachine()
const keyboardSmoother = new EmaSmoother(1, false)
const calibrationSteps: readonly { step: CalibrationStep; label: string }[] = [
  { step: 'center', label: 'Hold Center' },
  { step: 'left', label: 'Lean Left' },
  { step: 'right', label: 'Lean Right' },
]
const calibrationDuration = 5000

const camera = document.querySelector<HTMLVideoElement>('#camera')!
const cameraToggle = document.querySelector<HTMLButtonElement>('#camera-toggle')!
const cameraStatus = document.querySelector<HTMLSpanElement>('#camera-status')!
const previewPlaceholder = document.querySelector<HTMLDivElement>('#preview-placeholder')!
const faceStatus = document.querySelector<HTMLSpanElement>('#face-status')!
const faceCount = document.querySelector<HTMLElement>('#face-count')!
const fpsValue = document.querySelector<HTMLElement>('#fps-value')!
const stateDisplay = document.querySelector<HTMLDivElement>('#state-display')!
const leanState = document.querySelector<HTMLElement>('#lean-state')!
const stateDetail = document.querySelector<HTMLElement>('#state-detail')!
const positionMarker = document.querySelector<HTMLSpanElement>('#position-marker')!
const positionValue = document.querySelector<HTMLElement>('#position-value')!
const calibrationChip = document.querySelector<HTMLSpanElement>('#calibration-chip')!
const calibrationPrompt = document.querySelector<HTMLElement>('#calibration-prompt')!
const calibrationStepCount = document.querySelector<HTMLElement>('#calibration-step-count')!
const calibrationProgress = document.querySelector<HTMLSpanElement>('#calibration-progress')!
const calibrationInstruction = document.querySelector<HTMLDivElement>('#calibration-instruction')!
const calibrateButton = document.querySelector<HTMLButtonElement>('#calibrate-button')!
const keyboardToggle = document.querySelector<HTMLInputElement>('#keyboard-toggle')!
const keyboardStatus = document.querySelector<HTMLElement>('#keyboard-status')!
const passCount = document.querySelector<HTMLElement>('#pass-count')!
const failCount = document.querySelector<HTMLElement>('#fail-count')!

let cameraActive = false
let cameraRequest = 0
let keyboardTestMode = false
let keyboardState: LeanState | null = null
let keyboardPosition: number | null = null
let currentPosition: number | null = null
let activeCalibrationStep: CalibrationStep | null = null
let calibrationStartedAt = 0
let calibrationTimer: number | null = null
let previousFrameTimestamp = 0
let passTotal = 0
let failTotal = 0

function renderSignal(): void {
  const displayPosition = keyboardPosition ?? currentPosition
  const state = keyboardState ?? stateMachine.state

  // A stance held through a short dropout stays on screen instead of flashing NO FACE.
  leanState.textContent = displayPosition === null && state === 'CENTER' ? 'NO FACE' : state
  stateDisplay.dataset.state = state
  stateDetail.textContent = keyboardState
    ? 'Keyboard fallback active'
    : displayPosition === null
      ? 'Waiting for a face in frame'
      : state === 'CENTER'
        ? 'Neutral position locked'
        : 'Lean threshold crossed'
  positionMarker.style.left = `${(displayPosition ?? 0.5) * 100}%`
  positionValue.textContent = displayPosition === null ? '--' : `${Math.round(displayPosition * 100)}%`
}

function handleFrame(frame: LeanTrackerFrame): void {
  if (frame.error) {
    cameraActive = false
    currentPosition = null
    cameraToggle.innerHTML = '<span class="button-icon" aria-hidden="true">◉</span> Enable camera'
    cameraStatus.textContent = 'CAMERA LOST'
    cameraStatus.classList.remove('status-live')
    cameraStatus.classList.add('status-error')
    previewPlaceholder.classList.remove('is-hidden')
    calibrateButton.disabled = true
    stateMachine.reset()
    cancelCalibration(`${frame.error} A/D and arrow keys remain available.`)
    renderSignal()
    return
  }

  currentPosition = frame.position
  faceCount.textContent = String(frame.faceCount)
  faceStatus.textContent = frame.faceCount > 0 ? `LARGEST FACE LOCK · ${frame.faceCount} DETECTED` : 'NO FACE LOCK'

  if (previousFrameTimestamp > 0 && frame.timestamp > previousFrameTimestamp) {
    const instantaneousFps = 1000 / (frame.timestamp - previousFrameTimestamp)
    fpsValue.textContent = String(Math.round(instantaneousFps))
  }
  previousFrameTimestamp = frame.timestamp

  if (frame.position !== null && activeCalibrationStep) calibrator.recordSample(activeCalibrationStep, frame.position)
  stateMachine.update(frame.position, frame.timestamp)

  renderSignal()
}

function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Camera permission denied. A/D and arrow keys are ready as fallback.'
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'No webcam found. A/D and arrow keys are ready as fallback.'
    }
    if (error.name === 'NotReadableError') return 'The camera is busy in another app. Keyboard controls remain available.'
  }
  return error instanceof Error ? `${error.message} Keyboard controls remain available.` : 'Camera setup failed. Keyboard controls remain available.'
}

function cancelCalibration(message: string): void {
  if (calibrationTimer !== null) window.clearInterval(calibrationTimer)
  calibrationTimer = null
  activeCalibrationStep = null
  calibrator.reset()
  calibrationProgress.style.width = '0%'
  calibrationStepCount.textContent = 'READY'
  calibrationPrompt.textContent = 'Three poses · five seconds total'
  calibrationInstruction.textContent = message
  calibrateButton.textContent = 'Start 5-second calibration ↗'
  calibrateButton.disabled = !cameraActive
}

function completeCalibration(): void {
  if (calibrationTimer !== null) window.clearInterval(calibrationTimer)
  calibrationTimer = null
  activeCalibrationStep = null

  try {
    const thresholds = calibrator.getThresholds()
    if (!thresholds) {
      throw new Error(calibrator.isMovementTooSmall
        ? 'Lean further to each side and try again.'
        : 'No face was tracked for all three poses. Keep your face in frame and try again.')
    }

    stateMachine.setThresholds(thresholds)
    calibrationChip.textContent = 'CALIBRATED'
    calibrationChip.classList.remove('status-muted')
    calibrationChip.classList.add('status-ready')
    calibrationPrompt.textContent = 'Calibration locked'
    calibrationStepCount.textContent = 'COMPLETE'
    calibrationInstruction.textContent = 'Asymmetric thresholds are tuned to your neutral and lean positions.'
    calibrationProgress.style.width = '100%'
    calibrateButton.textContent = 'Recalibrate ↗'
    calibrateButton.disabled = !cameraActive
  } catch (error) {
    calibrationChip.textContent = 'TRY AGAIN'
    calibrationInstruction.textContent = error instanceof Error ? error.message : 'Calibration could not be completed.'
    calibrateButton.textContent = 'Retry calibration ↗'
    calibrateButton.disabled = !cameraActive
  }

  renderSignal()
}

function startCalibration(): void {
  if (!cameraActive) return

  calibrator.reset()
  calibrationStartedAt = performance.now()
  activeCalibrationStep = calibrationSteps[0].step
  calibrateButton.disabled = true
  calibrationChip.textContent = 'CALIBRATING'
  calibrationChip.classList.remove('status-ready')
  calibrationChip.classList.add('status-muted')
  calibrationPrompt.textContent = 'Follow the pose prompts'
  calibrateButton.textContent = 'Calibration in progress…'

  const updateCalibration = (): void => {
    const elapsed = performance.now() - calibrationStartedAt
    const progress = Math.min(1, elapsed / calibrationDuration)
    const stageIndex = Math.min(calibrationSteps.length - 1, Math.floor(progress * calibrationSteps.length))
    const stage = calibrationSteps[stageIndex]

    activeCalibrationStep = stage.step
    calibrationProgress.style.width = `${progress * 100}%`
    calibrationStepCount.textContent = `${stageIndex + 1} / 3`
    calibrationInstruction.textContent = `${stage.label} · ${Math.max(0, (calibrationDuration - elapsed) / 1000).toFixed(1)}s remaining`

    if (progress >= 1) completeCalibration()
  }

  updateCalibration()
  calibrationTimer = window.setInterval(updateCalibration, 40)
}

cameraToggle.addEventListener('click', async () => {
  if (cameraActive) {
    tracker.stop()
    cameraActive = false
    currentPosition = null
    cameraToggle.innerHTML = '<span class="button-icon" aria-hidden="true">◉</span> Enable camera'
    cameraStatus.textContent = 'CAMERA OFF'
    cameraStatus.classList.remove('status-error', 'status-live')
    previewPlaceholder.classList.remove('is-hidden')
    calibrateButton.disabled = true
    stateMachine.reset()
    cancelCalibration('Camera stopped. Connect it again to calibrate.')
    renderSignal()
    return
  }

  const request = ++cameraRequest
  cameraToggle.disabled = true
  cameraStatus.textContent = 'CONNECTING…'
  cameraStatus.classList.remove('status-error')
  try {
    await tracker.start(camera, handleFrame)
    if (request !== cameraRequest) return
    cameraActive = true
    previewPlaceholder.classList.add('is-hidden')
    cameraStatus.textContent = 'LOCAL TRACKING'
    cameraStatus.classList.add('status-live')
    cameraToggle.innerHTML = '<span class="button-icon" aria-hidden="true">◉</span> Stop camera'
    calibrateButton.disabled = false
    calibrationInstruction.textContent = 'Start calibration and follow Hold Center → Lean Left → Lean Right.'
  } catch (error) {
    if (request !== cameraRequest) return
    cameraStatus.textContent = 'CAMERA UNAVAILABLE'
    cameraStatus.classList.add('status-error')
    calibrationInstruction.textContent = cameraErrorMessage(error)
  } finally {
    if (request === cameraRequest) cameraToggle.disabled = false
  }
})

calibrateButton.addEventListener('click', startCalibration)

keyboardToggle.addEventListener('change', () => {
  keyboardTestMode = keyboardToggle.checked
  keyboardStatus.textContent = keyboardTestMode ? 'TEST MODE ON' : 'KEYS READY'
  keyboardStatus.classList.toggle('keyboard-active', keyboardTestMode)
})

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input:not([type="checkbox"]), textarea, select'))
}

window.addEventListener('keydown', (event) => {
  if (isEditableTarget(event.target)) return

  const key = event.key.toLowerCase()
  if (key === 'a' || event.key === 'ArrowLeft') {
    event.preventDefault()
    keyboardState = 'LEFT'
    keyboardPosition = keyboardSmoother.update(0.15)
  } else if (key === 'd' || event.key === 'ArrowRight') {
    event.preventDefault()
    keyboardState = 'RIGHT'
    keyboardPosition = keyboardSmoother.update(0.85)
  } else {
    return
  }

  keyboardStatus.textContent = keyboardTestMode ? `TEST MODE · ${keyboardState}` : `KEYBOARD · ${keyboardState}`
  keyboardStatus.classList.add('keyboard-active')
  renderSignal()
})

window.addEventListener('keyup', (event) => {
  if (!['a', 'd', 'arrowleft', 'arrowright'].includes(event.key.toLowerCase())) return
  keyboardState = null
  keyboardPosition = null
  keyboardSmoother.reset()
  keyboardStatus.textContent = keyboardTestMode ? 'TEST MODE ON' : 'KEYS READY'
  keyboardStatus.classList.toggle('keyboard-active', keyboardTestMode)
  renderSignal()
})

window.addEventListener('blur', () => {
  keyboardState = null
  keyboardPosition = null
  keyboardSmoother.reset()
  keyboardStatus.textContent = keyboardTestMode ? 'TEST MODE ON' : 'KEYS READY'
  keyboardStatus.classList.toggle('keyboard-active', keyboardTestMode)
  renderSignal()
})

document.querySelector<HTMLButtonElement>('#pass-button')!.addEventListener('click', () => {
  passTotal += 1
  passCount.textContent = String(passTotal)
})

document.querySelector<HTMLButtonElement>('#fail-button')!.addEventListener('click', () => {
  failTotal += 1
  failCount.textContent = String(failTotal)
})

window.addEventListener('pagehide', () => {
  cameraRequest += 1
  if (calibrationTimer !== null) window.clearInterval(calibrationTimer)
  calibrationTimer = null
  tracker.stop()
  cameraActive = false
  currentPosition = null
  cameraToggle.disabled = false
  cameraToggle.innerHTML = '<span class="button-icon" aria-hidden="true">◉</span> Enable camera'
  cameraStatus.textContent = 'CAMERA OFF'
  cameraStatus.classList.remove('status-error', 'status-live')
  previewPlaceholder.classList.remove('is-hidden')
  calibrateButton.disabled = true
  cancelCalibration('Camera paused while this page is away. Re-enable it to calibrate.')
})
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return
  cameraActive = false
  cameraStatus.textContent = 'CAMERA OFF'
  cameraStatus.classList.remove('status-error', 'status-live')
  previewPlaceholder.classList.remove('is-hidden')
  cameraToggle.innerHTML = '<span class="button-icon" aria-hidden="true">◉</span> Enable camera'
  calibrateButton.disabled = true
})
renderSignal()
