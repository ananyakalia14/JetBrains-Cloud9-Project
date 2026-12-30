import './game.css'
import { createPublisher } from '../board/sync'
import {
  leanAmount,
  LeanCalibrator,
  LeanStateMachine,
  orientStance,
  type CalibrationStep,
  type LeanCalibrationThresholds,
  type LeanState,
} from '../vision/leanMath'
import { LeanTracker, type LeanTrackerFrame } from '../vision/leanTracker'
import { LeanToStart, type LeanToStartStatus } from './attract'
import { GameAssets } from './assets'
import { GameAudio } from './audio'
import { calibrationOutcome } from './calibrationFlow'
import { ChallengeSlot, challengeVerdict, type Challenge } from './challenge'
import { coachInsight } from './coachInsight'
import { AttractDemo } from './demo'
import { GameEngine, rankGrade, ROUND_DURATION_MS, type GameEvent, type RoundMetrics } from './gameEngine'
import { Leaderboard, modeLabel, type PlayMode } from './leaderboard'
import { drawReplay, ReplayRecorder, type ReplayFrame } from './replay'
import { downloadScoreCard } from './scoreCardExport'
import { GameRenderer, VIEW_HEIGHT, VIEW_WIDTH } from './renderer'
import { isTextEntryTarget, resolveGlobalShortcut } from './keyboardShortcuts'
import {
  fasterSide,
  InactivityCountdown,
  ResultActionGate,
  RESULTS_GUARD_MS,
  sanitizeInitials,
  type ScoreEntry,
  type ScoreSubmitHandler,
} from './results'
import { canOpenStaffPanel, createStaffPanel } from './staffPanel'
import { HeldLeanKeys } from './input'
import { roundPrompt } from './onboarding'
import { paceRace } from './pace'

const CALIBRATION_MS = 5000
/** How often spectators get the score while a round runs. */
const LIVE_INTERVAL_MS = 250
/** Gives a player who started by leaning time to straighten up before sampling. */
const LEAN_START_LEAD_MS = 1200
/** Long enough to read "Lean further" and straighten up again. */
const RETRY_LEAD_MS = 2200
/** Stops a player who is still clicking at the buzzer from skipping the score card. */
const TOP_STRIP_SIZE = 5
/** Samples taken while the player is still moving into a pose are ignored. */
const POSE_SETTLE_MS = 600
const CALIBRATION_STEPS: readonly { step: CalibrationStep; label: string }[] = [
  { step: 'center', label: 'Hold Center' },
  { step: 'left', label: '◀ Lean Left' },
  { step: 'right', label: 'Lean Right ▶' },
]
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main id="game-stage" class="stage">
    <canvas id="game-canvas" aria-label="Lean and Clear tactical range"></canvas>
    <video id="game-video" autoplay muted playsinline aria-hidden="true"></video>

    <div class="stage-actions">
      <button id="flip-button" type="button" aria-label="Flip left and right" title="Flip left and right" aria-pressed="false" hidden><span class="control-icon" aria-hidden="true">⇄</span><span class="control-label">Flip L/R</span></button>
      <button id="pulse-button" type="button" aria-label="Tactical pulse on" title="Tactical pulse" aria-pressed="true"><span class="control-icon" aria-hidden="true">◉</span><span class="control-label">Pulse on</span></button>
      <button id="mute-button" type="button" aria-label="Sound on" title="Sound" aria-pressed="false"><span class="control-icon" aria-hidden="true">♪</span><span class="control-label">Sound on</span></button>
      <button id="menu-button" type="button" aria-label="Return to menu" title="Menu" hidden><span class="control-icon" aria-hidden="true">☰</span><span class="control-label">Menu</span></button>
    </div>
    <p id="camera-fallback" class="camera-fallback" role="alert" hidden></p>
    <p id="lighting-status" class="lighting-status" role="status" hidden></p>
    <p id="round-prompt" class="round-prompt" role="status" hidden><strong></strong><span></span></p>

    <section id="start-screen" class="screen">
      <p class="eyebrow">45-SECOND TACTICAL RANGE</p>
      <h1>LEAN <span>&amp;</span> CLEAR</h1>
      <div id="challenge-banner" class="challenge-banner" hidden>
        <p id="challenge-text" role="status"></p>
        <button id="challenge-cancel" type="button">Cancel</button>
      </div>
      <ol class="how-to" aria-label="How to play">
        <li><strong>LEAN</strong> to uncover<small>or hold A / D</small></li>
        <li class="fire"><strong>CLICK</strong> red drones<small>before they fire</small></li>
        <li class="hold"><strong>DON'T CLICK</strong> cyan<small>friendly decoys</small></li>
      </ol>
      <div class="preview">
        <video id="attract-preview" autoplay muted playsinline aria-label="Mirrored webcam preview"></video>
        <p id="preview-status"></p>
      </div>
      <div id="lean-bar" class="lean-bar" hidden>
        <span id="lean-fill"></span>
        <strong><i>◀</i> LEAN TO START · OR CHOOSE A MODE <i>▶</i></strong>
      </div>
      <div class="actions">
        <button id="webcam-button" class="primary" type="button">Play with Webcam</button>
        <button id="keyboard-button" class="keyboard" type="button">No Camera? Play with Keyboard (A/D)</button>
      </div>
      <p id="start-message" class="message" role="alert"></p>
      <div class="top-strip"></div>
      <p class="privacy">◈ Camera stays on this device — never saved</p>
    </section>

    <section id="calibration-screen" class="screen screen-calibration" hidden>
      <p class="eyebrow">CALIBRATION</p>
      <h2 id="calibration-label" aria-live="assertive">Starting camera…</h2>
      <div class="progress"><span id="calibration-progress"></span></div>
    </section>

    <section id="results-screen" class="screen" hidden>
      <p id="results-eyebrow" class="eyebrow">ROUND COMPLETE</p>
      <dl class="score-card">
        <div class="score-main"><dt>Final score</dt><dd id="result-score"></dd></div>
        <div class="score-rank"><dt>Rank</dt><dd id="result-grade"></dd></div>
        <div id="left-card" class="reaction"><dt>Left avg reaction</dt><dd id="result-left"></dd></div>
        <div id="right-card" class="reaction"><dt>Right avg reaction</dt><dd id="result-right"></dd></div>
        <div><dt>Accuracy</dt><dd id="result-accuracy"></dd></div>
        <div><dt>Exposure</dt><dd id="result-exposure"></dd></div>
        <div><dt>Best streak</dt><dd id="result-streak"></dd></div>
      </dl>
      <div class="debrief">
        <section class="coach-card" aria-live="polite">
          <p class="coach-eyebrow">POST-ROUND COACH</p>
          <h2 id="coach-title"></h2>
          <p id="coach-sentence"></p>
        </section>
        <section class="highlight-card" aria-label="Telemetry replay">
          <p class="highlight-title">HIGHLIGHT REPLAY <span>(5s · Telemetry Only)</span></p>
          <canvas id="replay-canvas" width="640" height="200" aria-label="Looping gameplay telemetry replay"></canvas>
        </section>
      </div>
      <p id="result-details" class="details"></p>
      <form id="initials-form" class="actions" autocomplete="off">
        <label for="initials-input">Initials</label>
        <input id="initials-input" maxlength="3" placeholder="AAA" spellcheck="false" />
        <button id="submit-button" class="primary" type="submit">Play Again</button>
        <button id="challenge-button" type="button">Challenge a Friend</button>
        <button id="save-card-button" type="button">Save Score Card (PNG)</button>
        <button id="results-menu-button" type="button">Main Menu</button>
      </form>
      <p id="daily-rank" class="daily-rank" role="status"></p>
      <p id="countdown" class="countdown"></p>
      <div class="top-strip"></div>
      <p class="privacy">◈ Camera stays on this device — never saved</p>
    </section>
  </main>
`

const element = <T extends HTMLElement>(id: string): T => document.querySelector<T>(`#${id}`)!

const canvas = element<HTMLCanvasElement>('game-canvas')
const stage = element<HTMLElement>('game-stage')
const video = element<HTMLVideoElement>('game-video')
const startScreen = element('start-screen')
const calibrationScreen = element('calibration-screen')
const resultsScreen = element('results-screen')
const startMessage = element('start-message')
const calibrationLabel = element('calibration-label')
const calibrationProgress = element('calibration-progress')
const webcamButton = element<HTMLButtonElement>('webcam-button')
const muteButton = element<HTMLButtonElement>('mute-button')
const pulseButton = element<HTMLButtonElement>('pulse-button')
const menuButton = element<HTMLButtonElement>('menu-button')
const flipButton = element<HTMLButtonElement>('flip-button')
const attractPreview = element<HTMLVideoElement>('attract-preview')
const previewStatus = element('preview-status')
const leanBar = element('lean-bar')
const leanFill = element('lean-fill')
const initialsForm = element<HTMLFormElement>('initials-form')
const initialsInput = element<HTMLInputElement>('initials-input')
const replayCanvas = element<HTMLCanvasElement>('replay-canvas')
const saveCardButton = element<HTMLButtonElement>('save-card-button')
const countdownLabel = element('countdown')
const submitButton = element<HTMLButtonElement>('submit-button')
const dailyRank = element('daily-rank')
const cameraFallback = element('camera-fallback')
const lightingStatus = element('lighting-status')
const promptPanel = element('round-prompt')
const challengeBanner = element('challenge-banner')
const challengeText = element('challenge-text')

const engine = new GameEngine()
const assets = new GameAssets()
const renderer = new GameRenderer(canvas, assets)
const demo = new AttractDemo()
const replay = new ReplayRecorder()
const audio = new GameAudio()
const tracker = new LeanTracker()
const calibrator = new LeanCalibrator()
const leanMachine = new LeanStateMachine()
const leanToStart = new LeanToStart()
const countdown = new InactivityCountdown()
const resultGate = new ResultActionGate()
const heldKeys = new HeldLeanKeys()
const challengeSlot = new ChallengeSlot()

const leaderboard = new Leaderboard()
const publish = createPublisher(leaderboard)
const staffPanel = createStaffPanel(leaderboard, () => {
  renderTopStrips()
  publish()
})

let mode: PlayMode = 'keyboard'
let session = 0
let cameraWanted = false
let cameraReady = false
let cameraStart: Promise<void> | null = null
let pendingResult: Omit<ScoreEntry, 'initials'> | null = null
let calibrationStartedAt: number | null = null
let calibrationLeadMs = 0
let calibrationRetried = false
let leanStance: LeanState = 'CENTER'
let thresholds: LeanCalibrationThresholds | null = null
/** Continuous head position for the cover gauge, before Flip L/R. */
let headLean = 0
let flipped = false
let stance: LeanState = 'CENTER'
let pointer: { x: number; y: number } | null = null
let frameHandle: number | null = null
let frameRunning = false
let topStripTimer: number | null = null
let activeBenchmark: { readonly label: string; readonly score: number } | null = null
let highlightFrames: readonly ReplayFrame[] = []
let replayStartedAt = 0
let resultsMetrics: RoundMetrics | null = null
let exportInitials = 'AAA'
let roundStartedAt = 0
let hasFired = false
/** The challenge the current round is answering. */
let activeChallenge: Challenge | null = null
/** Spectators always compare with the pro or today's leader, even during a friend challenge. */
let spectatorBenchmark: { readonly label: string; readonly score: number } | null = null
let liveSentAt = -Infinity

function publishLive(now: number): void {
  if (engine.state !== 'PLAYING' || now - liveSentAt < LIVE_INTERVAL_MS) return
  liveSentAt = now

  const { score } = engine.getMetrics()
  const benchmark = spectatorBenchmark
  publish.live({
    score,
    streak: engine.currentStreak,
    remainingMs: engine.timeRemainingMs,
    pace: benchmark
      ? { label: benchmark.label, delta: paceRace(score, benchmark.score, ROUND_DURATION_MS - engine.timeRemainingMs).delta }
      : null,
    target: activeChallenge?.score ?? null,
  })
}

function renderChallengeBanner(): void {
  const challenge = challengeSlot.current(performance.now())
  challengeBanner.hidden = challenge === null
  if (!challenge) return

  const text = `FRIEND CHALLENGE · Same drones. Beat ${challenge.initials}: ${challenge.score}`
  if (challengeText.textContent !== text) challengeText.textContent = text
}

function updatePrompt(now: number): void {
  const prompt = engine.state === 'PLAYING' ? roundPrompt(mode, now - roundStartedAt, hasFired) : null
  promptPanel.hidden = prompt === null
  if (!prompt) return

  const [move, fire] = promptPanel.children
  // Unchanged text is left alone, so a screen reader announces it once.
  if (move.textContent !== prompt.move) move.textContent = prompt.move
  if (fire.textContent !== prompt.fire) fire.textContent = prompt.fire
}

function bestAvailableBenchmark(): { readonly label: string; readonly score: number } | null {
  const pro = leaderboard.getProBenchmark()
  if (pro) return { label: 'PRO', score: pro.score }
  const leader = leaderboard.getTopToday(1)[0]
  return leader ? { label: '#1', score: leader.score } : null
}

function renderTopStrips(highlightId?: string): void {
  const top = leaderboard.getTopToday(TOP_STRIP_SIZE)
  for (const strip of document.querySelectorAll('.top-strip')) {
    const title = document.createElement('strong')
    title.textContent = top.length > 0 ? 'TOP 5 TODAY' : 'TOP 5 TODAY — no scores yet, be the first!'
    const items = top.map((entry, index) => {
      const item = document.createElement('span')
      item.textContent = `${index + 1}. ${entry.initials} ${entry.score}`
      item.classList.toggle('is-you', entry.id === highlightId)
      const played = document.createElement('small')
      played.textContent = ` ${modeLabel(entry.mode)}`
      item.append(played)
      return item
    })
    strip.replaceChildren(title, ...items)
  }
}

const onScoreSubmit: ScoreSubmitHandler = ({ initials, grade, mode, metrics, bestReactionMs }) => {
  const { score, accuracyPercent } = metrics
  const saved = leaderboard.addEntry({ initials, score, grade, accuracyPercent, bestReactionMs, mode, archetypeTitle: coachInsight(metrics).title })
  const rank = leaderboard.getRankForEntry(saved.id)
  dailyRank.textContent = `${saved.initials} · #${rank} TODAY`
  renderTopStrips(saved.id)
  publish(rank === 1 ? 'NEW_TOP' : 'READY')
}

function showScreen(screen: HTMLElement | null): void {
  for (const candidate of [startScreen, calibrationScreen, resultsScreen]) candidate.hidden = candidate !== screen
  menuButton.hidden = screen === startScreen
  flipButton.hidden = screen === startScreen ? !cameraReady : mode !== 'webcam'
  canvas.classList.toggle('is-playing', screen === null)
  stage.classList.toggle('is-compact', screen === null || screen === resultsScreen)
}

function showCamera(status: string): void {
  attractPreview.srcObject = cameraReady ? video.srcObject : null
  previewStatus.textContent = status
  leanBar.hidden = false
  if (!startScreen.hidden) flipButton.hidden = !cameraReady
}

function renderLeanBar({ direction, progress }: LeanToStartStatus): void {
  leanBar.dataset.direction = orientStance(direction ?? 'CENTER', flipped)
  leanFill.style.width = `${progress * 50}%`
}

/** Only one camera request runs at a time, so a second caller cannot leak a stream. */
function ensureCamera(): Promise<void> {
  cameraWanted = true
  if (cameraReady) return Promise.resolve()

  cameraStart ??= tracker
    .start(video, handleFrame)
    .then(() => {
      // The player switched to the keyboard while the camera was still starting.
      if (!cameraWanted) return tracker.stop()
      cameraReady = true
    })
    .finally(() => {
      cameraStart = null
    })
  return cameraStart
}

function releaseCamera(): void {
  cameraWanted = false
  if (cameraStart) return

  cameraReady = false
  tracker.stop()
  showCamera('')
}

function cameraError(error: unknown): string {
  const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  return `${denied ? 'Camera permission denied.' : 'Camera unavailable.'} Play with the keyboard instead.`
}

/** Held keys override the webcam so the keyboard fallback always works. */
function currentStance(): LeanState {
  if (heldKeys.stance) return heldKeys.stance
  return mode === 'webcam' ? orientStance(leanStance, flipped) : 'CENTER'
}

function currentLeanPosition(): number {
  if (mode === 'webcam' && !heldKeys.stance) return flipped ? -headLean : headLean
  return stance === 'LEFT' ? -1 : stance === 'RIGHT' ? 1 : 0
}

function captureReplay(now: number): void {
  replay.sample({
    now,
    leanPos: currentLeanPosition(),
    stance,
    activeTargets: engine.targets.map((target) => ({
      id: target.id,
      lane: target.lane,
      kind: target.kind,
      slot: target.slot,
      charge: (now - target.spawnedAt) / Math.max(1, target.expiresAt - target.spawnedAt),
    })),
    score: engine.getMetrics().score,
  })
}

function handleEvents(events: readonly GameEvent[], now: number, click: { readonly x: number; readonly y: number } | null = null): void {
  renderer.react(events, now, pointer)
  for (const event of events) {
    if (event.type === 'TAG' || event.type === 'ARMOR_CRACK' || event.type === 'DECOY_TAG' || event.type === 'MISS') hasFired = true

    if (event.type === 'TAG' || event.type === 'ARMOR_CRACK') {
      replay.addEvent('TAG', now, (click?.x ?? VIEW_WIDTH / 2) / VIEW_WIDTH, (click?.y ?? VIEW_HEIGHT / 2) / VIEW_HEIGHT)
    } else if (event.type === 'DECOY_TAG') {
      replay.addEvent('DECOY', now, (click?.x ?? VIEW_WIDTH / 2) / VIEW_WIDTH, (click?.y ?? VIEW_HEIGHT / 2) / VIEW_HEIGHT)
    } else if (event.type === 'MISS') {
      replay.addEvent('MISS', now, (click?.x ?? VIEW_WIDTH / 2) / VIEW_WIDTH, (click?.y ?? VIEW_HEIGHT / 2) / VIEW_HEIGHT)
    } else if (event.type === 'JIGGLE_BONUS') replay.addEvent('JIGGLE', now)

    if (event.type === 'SPAWN') {
      const { id, kind, lane, expiresAt } = event.target
      audio.spawn(lane)
      if (kind !== 'DECOY') audio.charge(id, lane, expiresAt - now)
    } else if (event.type === 'TAG') {
      audio.stopCharge(event.target.id)
      audio.tag(event.streak, event.target.lane)
    } else if (event.type === 'ARMOR_CRACK') {
      audio.shieldCrack(event.target.lane)
    } else if (event.type === 'DECOY_TAG') audio.decoy(event.target.lane)
    else if (event.type === 'DAMAGE') {
      audio.stopCharge(event.target.id)
      audio.damage()
    } else if (event.type === 'COVERED') audio.stopCharge(event.target.id)
    else if (event.type === 'ROUND_END') showResults(event.metrics, now)
  }
}

function silenceRound(): void {
  audio.stopAllCharges()
  audio.stopPulse()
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
  heldKeys.clear()
  resultGate.reset()
  pendingResult = null
  initialsInput.blur()
  renderer.reset()
  replay.reset()
  replay.start(now)
  highlightFrames = []
  resultsMetrics = null
  exportInitials = 'AAA'
  silenceRound()
  activeChallenge = challengeSlot.current(now)
  activeBenchmark = activeChallenge
    ? { label: `BEAT ${activeChallenge.score}`, score: activeChallenge.score }
    : bestAvailableBenchmark()
  spectatorBenchmark = bestAvailableBenchmark()
  liveSentAt = -Infinity
  publish('IN_PROGRESS')
  engine.startRound(now, activeChallenge?.script)
  roundStartedAt = now
  hasFired = false
  stance = currentStance()
  engine.setStance(stance, now)
  showScreen(null)
}

function showResults(metrics: RoundMetrics, now: number): void {
  heldKeys.clear()
  silenceRound()
  captureReplay(now)
  highlightFrames = replay.finish({
    now,
    leanPos: currentLeanPosition(),
    stance,
    activeTargets: [],
    score: metrics.score,
  })
  replayStartedAt = now
  resultsMetrics = metrics
  drawReplay(replayCanvas, highlightFrames, 0)
  const percent = (value: number): string => `${Math.round(value)}%`
  const milliseconds = (value: number | null): string => (value === null ? '—' : `${Math.round(value)} ms`)

  element('result-score').textContent = String(metrics.score)
  element('result-accuracy').textContent = percent(metrics.accuracyPercent)
  element('result-exposure').textContent = percent(metrics.exposurePercent)
  element('result-left').textContent = milliseconds(metrics.avgReactionLeftMs)
  element('result-right').textContent = milliseconds(metrics.avgReactionRightMs)
  element('result-streak').textContent = String(metrics.bestStreak)
  element('result-details').textContent =
    `Hits ${metrics.hits} · Misses ${metrics.misses} · Decoys clicked ${metrics.decoysTriggered} · Hits taken ${metrics.hitsTaken} · Jiggle returns ${metrics.jiggleBonuses}`
  element('results-eyebrow').textContent = activeChallenge
    ? `FRIEND CHALLENGE · ${challengeVerdict(metrics.score, activeChallenge)}`
    : 'ROUND COMPLETE'
  if (activeChallenge) challengeSlot.clear()
  activeChallenge = null
  const insight = coachInsight(metrics)
  element('coach-title').textContent = insight.title
  element('coach-sentence').textContent = insight.sentence

  const grade = rankGrade(metrics.score, metrics.accuracyPercent)
  const faster = fasterSide(metrics.avgReactionLeftMs, metrics.avgReactionRightMs)
  element('result-grade').textContent = grade
  element('result-grade').dataset.grade = grade
  element('left-card').classList.toggle('is-faster', faster === 'LEFT')
  element('right-card').classList.toggle('is-faster', faster === 'RIGHT')

  pendingResult = { grade, mode, metrics, bestReactionMs: engine.bestReactionMs }
  resultGate.reset()
  initialsInput.value = ''
  initialsInput.disabled = false
  resultsScreen.scrollTop = 0
  submitButton.textContent = 'Play Again'
  dailyRank.textContent = ''
  initialsForm.inert = true
  renderTopStrips()
  publish('READY')
  countdown.restart(performance.now())
  const request = session
  window.setTimeout(() => {
    if (request !== session || engine.state !== 'RESULTS') return
    initialsForm.inert = false
    initialsInput.focus()
  }, RESULTS_GUARD_MS)

  showScreen(resultsScreen)
  audio.fanfare()
}

function updateCountdown(now: number): void {
  if (engine.state !== 'RESULTS') return
  if (staffPanel.isOpen) countdown.restart(now)

  const remaining = countdown.tick(now)
  if (remaining <= 0) return showAttract()

  const seconds = `${Math.ceil(remaining / 1000)}s`
  countdownLabel.textContent = countdown.isPaused(now) ? `Countdown paused at ${seconds}` : `Next player in ${seconds}`
}

/** The attract screen. It keeps the camera running so the next player can lean to start. */
function showAttract(message = '', connectCamera = true): void {
  session += 1
  engine.reset()
  replay.reset()
  highlightFrames = []
  resultsMetrics = null
  demo.reset(performance.now())
  renderer.reset()
  silenceRound()
  leanToStart.reset()
  pendingResult = null
  heldKeys.clear()
  initialsInput.blur()
  activeChallenge = null
  challengeSlot.hold(performance.now())
  renderChallengeBanner()
  calibrationStartedAt = null
  leanStance = 'CENTER'
  headLean = 0
  stance = currentStance()
  startMessage.textContent = message
  renderLeanBar({ direction: null, progress: 0 })
  renderTopStrips()
  publish('READY')
  showScreen(startScreen)
  if (!connectCamera) return

  showCamera(cameraReady ? '' : 'Starting camera…')
  const request = session
  ensureCamera().then(
    () => {
      if (request === session) showCamera('')
    },
    (error: unknown) => {
      if (request !== session) return
      showCamera('Camera off')
      startMessage.textContent = cameraError(error)
    },
  )
}

function updateCalibration(now: number): void {
  if (engine.state !== 'CALIBRATING' || calibrationStartedAt === null) return

  const progress = Math.min(1, Math.max(0, (now - calibrationStartedAt) / CALIBRATION_MS))
  const stage = CALIBRATION_STEPS[Math.min(CALIBRATION_STEPS.length - 1, Math.floor(progress * CALIBRATION_STEPS.length))]
  const getReady = calibrationRetried ? 'Lean further — start from center' : 'Get ready — back to center'
  calibrationLabel.textContent = now < calibrationStartedAt ? getReady : stage.label
  calibrationProgress.style.width = `${progress * 100}%`
  if (progress < 1) return

  try {
    thresholds = calibrator.getThresholds()
    const outcome = calibrationOutcome(thresholds !== null, calibrator.isMovementTooSmall, calibrationRetried)
    if (outcome === 'RETRY') return retryCalibration()
    if (outcome === 'OFFER_KEYBOARD') {
      showAttract('Your lean was too small to track. Play with the keyboard, or try the webcam again.')
      element('keyboard-button').focus()
      return
    }
    if (outcome === 'NO_FACE') throw new Error('No face was tracked for all three poses.')
    leanMachine.setThresholds(thresholds)
    leanStance = 'CENTER'
    headLean = 0
    startRound()
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Calibration failed.'
    showAttract(`${reason} Try calibration again, or play with the keyboard.`)
  }
}

function retryCalibration(): void {
  calibrationRetried = true
  calibrator.reset()
  calibrationStartedAt = null
  calibrationLeadMs = RETRY_LEAD_MS
  calibrationLabel.textContent = 'Lean further — start from center'
  calibrationProgress.style.width = '0%'
}

function handleFrame(frame: LeanTrackerFrame): void {
  if (!cameraWanted) return
  const now = performance.now()

  if (frame.error) {
    lightingStatus.hidden = true
    handleCameraLoss(frame.error)
    return
  }

  lightingStatus.textContent = frame.lighting === 'DIM'
    ? 'Dim lighting — A/D mode also ready'
    : frame.lighting === 'WASHED_OUT'
      ? 'Washed-out lighting — A/D mode also ready'
      : ''
  lightingStatus.hidden = frame.lighting == null || engine.state === 'RESULTS'

  if (engine.state === 'IDLE') {
    // Staff working in the panel must not start a round by moving.
    if (staffPanel.isOpen) return leanToStart.reset()
    const status = leanToStart.update(frame.position, frame.timestamp)
    renderLeanBar(status)
    if (status.progress >= 1) void startWithWebcam(LEAN_START_LEAD_MS)
    return
  }

  if (engine.state === 'CALIBRATING') {
    calibrationStartedAt ??= now + calibrationLeadMs
    const stepDuration = CALIBRATION_MS / CALIBRATION_STEPS.length
    const elapsed = now - calibrationStartedAt
    const stage = CALIBRATION_STEPS[Math.floor(elapsed / stepDuration)]
    if (stage && frame.position !== null && elapsed % stepDuration >= POSE_SETTLE_MS) {
      calibrator.recordSample(stage.step, frame.position)
    }
    return
  }

  leanStance = leanMachine.update(frame.position, frame.timestamp)
  // A brief dropout keeps the last reading for as long as the stance is held.
  if (frame.position !== null && thresholds) headLean = leanAmount(frame.position, thresholds)
  else if (leanStance === 'CENTER') headLean = 0
  applyStance()
}

function handleCameraLoss(reason: string): void {
  cameraWanted = false
  cameraReady = false
  tracker.stop()
  mode = 'keyboard'
  leanStance = 'CENTER'
  headLean = 0
  heldKeys.clear()
  stance = 'CENTER'
  showCamera('Camera off')
  const message = `${reason} A/D and arrow keys are active; the round will continue.`
  cameraFallback.textContent = message
  cameraFallback.classList.remove('is-brief')
  cameraFallback.hidden = false

  if (engine.state === 'CALIBRATING') {
    showAttract(message, false)
    cameraFallback.hidden = true
    startMessage.textContent = message
  } else if (engine.state === 'IDLE') {
    startMessage.textContent = message
  }
}

async function startWithWebcam(leadMs = 0): Promise<void> {
  audio.unlock()
  cameraFallback.hidden = true
  heldKeys.clear()
  challengeSlot.hold(performance.now())
  const request = ++session
  mode = 'webcam'
  calibrator.reset()
  calibrationStartedAt = null
  calibrationLeadMs = leadMs
  calibrationRetried = false
  engine.beginCalibration()
  calibrationLabel.textContent = 'Starting camera…'
  calibrationProgress.style.width = '0%'
  startMessage.textContent = ''
  showScreen(calibrationScreen)
  publish('IN_PROGRESS')

  try {
    await ensureCamera()
  } catch (error) {
    if (request !== session) return
    cameraWanted = false
    showAttract(cameraError(error), false)
    showCamera('Camera off')
  }
}

function startWithKeyboard(): void {
  audio.unlock()
  session += 1
  releaseCamera()
  lightingStatus.hidden = true
  cameraFallback.hidden = false
  cameraFallback.classList.add('is-brief')
  cameraFallback.textContent = 'Keyboard mode active · A/D or arrow keys to lean.'
  mode = 'keyboard'
  startRound()
}

function toggleMute(): void {
  const muted = audio.toggleMute()
  muteButton.querySelector('.control-label')!.textContent = muted ? 'Muted' : 'Sound on'
  muteButton.setAttribute('aria-label', muted ? 'Sound muted' : 'Sound on')
  muteButton.setAttribute('aria-pressed', String(muted))
}

function togglePulse(): void {
  const on = audio.togglePulse()
  pulseButton.querySelector('.control-icon')!.textContent = on ? '◉' : '◎'
  pulseButton.querySelector('.control-label')!.textContent = on ? 'Pulse on' : 'Pulse off'
  pulseButton.setAttribute('aria-label', on ? 'Tactical pulse on' : 'Tactical pulse off')
  pulseButton.setAttribute('aria-pressed', String(on))
}

function toggleFlip(): void {
  flipped = !flipped
  flipButton.setAttribute('aria-pressed', String(flipped))
  flipButton.querySelector('.control-label')!.textContent = flipped ? 'L/R flipped' : 'Flip L/R'
  flipButton.setAttribute('aria-label', flipped ? 'Left and right flipped' : 'Flip left and right')
  applyStance()
}

function releaseKeys(): void {
  heldKeys.clear()
  applyStance()
}

webcamButton.addEventListener('click', () => void startWithWebcam())
element('keyboard-button').addEventListener('click', startWithKeyboard)
initialsForm.addEventListener('submit', (event) => {
  event.preventDefault()
  if (!pendingResult) return

  audio.unlock()
  const now = performance.now()
  const initials = sanitizeInitials(initialsInput.value)
  const action = resultGate.next(now, Boolean(initials))
  if (action === 'SAVE') {
    onScoreSubmit({ initials, ...pendingResult })
    exportInitials = initials
    initialsInput.disabled = true
    submitButton.textContent = 'Play Again'
    submitButton.focus()
    countdown.restart(now)
    return
  }
  if (action === 'WAIT') return
  startRound()
})
initialsInput.addEventListener('input', () => {
  initialsInput.value = sanitizeInitials(initialsInput.value)
  submitButton.textContent = initialsInput.value ? 'Save Score' : 'Play Again'
  countdown.typing(performance.now())
})
saveCardButton.addEventListener('click', async () => {
  if (!resultsMetrics) return
  saveCardButton.disabled = true
  try {
    const insight = coachInsight(resultsMetrics)
    await downloadScoreCard({
      initials: sanitizeInitials(initialsInput.value) || exportInitials,
      grade: rankGrade(resultsMetrics.score, resultsMetrics.accuracyPercent),
      archetype: insight.title,
      score: resultsMetrics.score,
      avgReactionLeftMs: resultsMetrics.avgReactionLeftMs,
      avgReactionRightMs: resultsMetrics.avgReactionRightMs,
      accuracyPercent: resultsMetrics.accuracyPercent,
      exposurePercent: resultsMetrics.exposurePercent,
      jiggleBonuses: resultsMetrics.jiggleBonuses,
      coachInsight: insight.sentence,
    })
  } catch {
    saveCardButton.textContent = 'PNG export unavailable'
    window.setTimeout(() => { saveCardButton.textContent = 'Save Score Card (PNG)' }, 1800)
  } finally {
    saveCardButton.disabled = false
  }
})
startScreen.querySelector('h1')!.addEventListener('click', (event) => {
  if (event.detail === 3) openStaffPanel()
})
element('results-menu-button').addEventListener('click', () => showAttract())
element('challenge-button').addEventListener('click', () => {
  if (!pendingResult || engine.state !== 'RESULTS') return

  audio.unlock()
  const now = performance.now()
  const initials = sanitizeInitials(initialsInput.value)
  // Typed initials are saved on the way out, so the first score is not lost.
  if (initials && resultGate.next(now, true) === 'SAVE') onScoreSubmit({ initials, ...pendingResult })
  challengeSlot.offer({ initials: initials || 'P1', score: pendingResult.metrics.score, script: engine.spawnLog }, now)
  showAttract()
})
element('challenge-cancel').addEventListener('click', () => {
  challengeSlot.clear()
  renderChallengeBanner()
})
menuButton.addEventListener('click', () => showAttract())
muteButton.addEventListener('click', () => {
  toggleMute()
  muteButton.blur()
})
pulseButton.addEventListener('click', () => {
  togglePulse()
  pulseButton.blur()
})
flipButton.addEventListener('click', () => {
  toggleFlip()
  flipButton.blur()
})

function noteActivity(): void {
  // Browsers keep audio locked until a gesture, which a lean-to-start never provides.
  audio.unlock()
  if (engine.state === 'RESULTS') countdown.restart(performance.now())
}

window.addEventListener('pointerdown', noteActivity)

/** Only between rounds, so the panel never covers a player mid-game. */
function openStaffPanel(): void {
  if (!canOpenStaffPanel(engine.state)) return
  releaseKeys()
  staffPanel.open()
}

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  if (!event.repeat) noteActivity()
  const editable = isTextEntryTarget(event.target instanceof HTMLElement ? event.target : null)
  const action = resolveGlobalShortcut({
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    isEditable: editable,
    state: engine.state,
  })
  if (action === 'STAFF') {
    event.preventDefault()
    if (event.repeat) return
    if (staffPanel.isOpen) staffPanel.close()
    else openStaffPanel()
    return
  }
  if (staffPanel.isOpen || event.ctrlKey || event.metaKey || event.altKey) return
  // Holding Enter on Save must not repeat into Play Again.
  if (event.repeat && key === 'enter') return event.preventDefault()

  if (editable && action !== 'MENU') return
  if (heldKeys.press(key)) {
    event.preventDefault()
    applyStance()
  } else if (action === 'MUTE' && !event.repeat) {
    toggleMute()
  } else if (key === 'p' && !event.repeat) {
    togglePulse()
  } else if (action === 'FLIP' && !event.repeat) {
    toggleFlip()
  } else if (action === 'REPLAY' && !event.repeat) {
    replayStartedAt = performance.now()
    drawReplay(replayCanvas, highlightFrames, 0)
  } else if (action === 'MENU') {
    showAttract()
  }
})

window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase()
  if (!heldKeys.release(key)) return
  applyStance()
})

window.addEventListener('blur', releaseKeys)
window.addEventListener('pagehide', () => {
  stopFrameLoop()
  stopTopStripTimer()
  publish('READY')
  publish.close()
  staffPanel.close()
  audio.close()
  tracker.stop()
  cameraReady = false
  cameraWanted = false
  showCamera('Camera off while this page is away')
})
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return
  showAttract('Camera is off after returning. Start webcam or use A/D.', false)
  startFrameLoop()
  startTopStripTimer()
})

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
  const shotEvents = engine.shoot(renderer.targetAt(pointer.x, pointer.y, engine.targets, now), now)
  if (!shotEvents.some(({ type }) => type === 'TAG' || type === 'ARMOR_CRACK' || type === 'DECOY_TAG' || type === 'MISS')) {
    replay.addEvent('CLICK', now, pointer.x / VIEW_WIDTH, pointer.y / VIEW_HEIGHT)
  }
  handleEvents(shotEvents, now, pointer)
})

function frame(): void {
  if (!frameRunning) return
  const now = performance.now()
  updateCalibration(now)
  if (engine.state === 'IDLE') renderer.react(demo.tick(now), now)
  else {
    const wasPlaying = engine.state === 'PLAYING'
    const events = engine.update(now)
    if (wasPlaying) captureReplay(now)
    handleEvents(events, now)
  }
  if (engine.state === 'PLAYING') audio.pulse(engine.timeRemainingMs)
  updateCountdown(now)
  updatePrompt(now)
  publishLive(now)
  if (engine.state === 'IDLE') renderChallengeBanner()
  if (engine.state === 'RESULTS') drawReplay(replayCanvas, highlightFrames, now - replayStartedAt)
  // Held keys and keyboard play let the gauge follow the camera instead of the face.
  const lean = mode === 'webcam' && !heldKeys.stance ? (flipped ? -headLean : headLean) : undefined
  const isAttract = engine.state === 'IDLE'
  renderer.draw({
    now,
    engine: isAttract ? demo.engine : engine,
    stance: isAttract ? demo.stance : stance,
    video: !isAttract && mode === 'webcam' ? video : null,
    pointer,
    lean: isAttract ? undefined : lean,
    benchmark: engine.state === 'PLAYING' ? activeBenchmark : null,
    attract: isAttract,
  })
  frameHandle = requestAnimationFrame(frame)
}

function startFrameLoop(): void {
  if (frameRunning) return
  frameRunning = true
  frameHandle = requestAnimationFrame(frame)
}

function stopFrameLoop(): void {
  frameRunning = false
  if (frameHandle !== null) cancelAnimationFrame(frameHandle)
  frameHandle = null
}

function startTopStripTimer(): void {
  if (topStripTimer === null) topStripTimer = window.setInterval(() => renderTopStrips(), 60_000)
}

function stopTopStripTimer(): void {
  if (topStripTimer !== null) window.clearInterval(topStripTimer)
  topStripTimer = null
}

showAttract()
startTopStripTimer()
// The first frame waits for the local images, so the stand-in art never flashes up.
void assets.preload().then(startFrameLoop)
