import './board.css'
import { LEADERBOARD_KEY, Leaderboard, modeLabel, type LeaderboardEntry } from '../game/leaderboard'
import {
  BOARD_SIZE,
  createSnapshot,
  LIVE_KEY,
  LiveFeed,
  openChannel,
  paceHeadline,
  readLive,
  readStatus,
  STATUS_KEY,
  StatusPill,
  type BoardSnapshot,
  type BoothStatus,
  type StatusStamp,
} from './sync'

const STATUS_LABELS: Record<BoothStatus, string> = {
  READY: 'READY FOR NEXT PLAYER',
  IN_PROGRESS: 'ROUND IN PROGRESS',
  NEW_TOP: 'NEW #1 SCORE!',
}

document.title = 'Lean & Clear — Live Booth Board'
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main class="board">
    <header>
      <h1>LEAN <span>&amp;</span> CLEAR — LIVE BOOTH BOARD</h1>
      <p id="status-pill" class="pill" role="status"></p>
    </header>
    <section id="live" class="live" aria-label="Current round" hidden>
      <div><span>Now playing</span><strong id="live-score"></strong></div>
      <div><span>Streak</span><strong id="live-streak"></strong></div>
      <div><span>Seconds left</span><strong id="live-time"></strong></div>
      <div id="live-pace-cell"><span id="live-pace-label"></span><strong id="live-pace"></strong></div>
      <div id="live-target-cell"><span>Score to beat</span><strong id="live-target"></strong></div>
    </section>
    <p id="pro-banner" class="pro" hidden>★ PRO BENCHMARK <strong id="pro-name"></strong> <strong id="pro-score"></strong> — CAN YOU BEAT IT?</p>
    <table>
      <thead>
        <tr><th>Rank</th><th>Initials</th><th>Score</th><th>Grade</th><th>Accuracy %</th><th>Fastest Peek (ms)</th><th>Mode</th><th>Archetype</th></tr>
      </thead>
      <tbody id="board-rows"></tbody>
    </table>
    <div id="top-celebration" class="top-celebration" aria-hidden="true"></div>
    <p id="board-empty" class="empty">No scores yet today — be the first!</p>
  </main>
`

const element = (id: string): HTMLElement => document.querySelector<HTMLElement>(`#${id}`)!

const leaderboard = new Leaderboard()
const pill = new StatusPill()
const feed = new LiveFeed()
let snapshot: BoardSnapshot
let rendered = ''
let channel: BroadcastChannel | null = null
let refreshTimer: number | null = null
let active = false
let initialized = false
let previousTopId: string | null = null

function row(entry: LeaderboardEntry, rank: number, isNewest: boolean): HTMLTableRowElement {
  const tr = document.createElement('tr')
  tr.classList.toggle('is-newest', isNewest)
  const cells = [
    `#${rank}`,
    entry.initials,
    String(entry.score),
    entry.grade,
    `${Math.round(entry.accuracyPercent)}%`,
    entry.bestReactionMs === null ? '—' : String(Math.round(entry.bestReactionMs)),
    modeLabel(entry.mode),
    entry.archetypeTitle || '—',
  ]
  for (const text of cells) tr.insertCell().textContent = text
  return tr
}

function show(next: BoardSnapshot): void {
  snapshot = next
  // The same change can arrive twice (channel and storage). Redrawing would restart the glow.
  const serialized = JSON.stringify(next)
  if (serialized === rendered) return
  rendered = serialized

  const topId = next.entries[0]?.id ?? null
  const isNewRecord = initialized && topId !== null && topId === next.newestId && topId !== previousTopId
  previousTopId = topId
  initialized = true

  element('board-rows').replaceChildren(
    ...next.entries.slice(0, BOARD_SIZE).map((entry, index) => row(entry, index + 1, entry.id === next.newestId)),
  )
  element('board-empty').hidden = next.entries.length > 0
  element('pro-banner').hidden = !next.pro
  element('pro-name').textContent = next.pro?.initials ?? ''
  element('pro-score').textContent = next.pro ? String(next.pro.score) : ''
  if (isNewRecord) celebrateTopRecord()
}

function celebrateTopRecord(): void {
  const burst = element('top-celebration')
  const particles = Array.from({ length: 18 }, (_, index) => {
    const particle = document.createElement('span')
    const angle = (Math.PI * 2 * index) / 18
    const distance = 56 + (index % 3) * 18
    particle.style.setProperty('--dx', `${Math.cos(angle) * distance}px`)
    particle.style.setProperty('--dy', `${Math.sin(angle) * distance}px`)
    particle.addEventListener('animationend', () => particle.remove(), { once: true })
    return particle
  })
  burst.replaceChildren(...particles)
}

function updatePill(): void {
  const status = pill.current(Date.now())
  const label = element('status-pill')
  if (label.dataset.status === status) return
  label.dataset.status = status
  label.textContent = STATUS_LABELS[status]
}

function updateLive(): void {
  const live = feed.current(Date.now())
  element('live').hidden = !live
  document.querySelector('.board')!.classList.toggle('is-live', !!live)
  if (!live) return

  element('live-score').textContent = String(live.score)
  element('live-streak').textContent = `×${live.streak}`
  element('live-time').textContent = String(Math.ceil(live.remainingMs / 1000))
  element('live-pace-cell').hidden = !live.pace
  if (live.pace) {
    const pace = paceHeadline(live.pace)
    element('live-pace-label').textContent = pace.label
    element('live-pace').textContent = pace.value
    element('live-pace-cell').classList.toggle('is-behind', live.pace.delta < 0)
  }
  element('live-target-cell').hidden = live.target === null
  element('live-target').textContent = String(live.target ?? '')
}

function receiveStatus(stamp: StatusStamp): void {
  pill.receive(stamp)
  if (stamp.status !== 'IN_PROGRESS') feed.end(stamp.at)
}

function reloadLive(): void {
  const live = readLive()
  if (live) feed.receive(live)
  updateLive()
}

function reloadSnapshot(): void {
  show(createSnapshot(leaderboard))
}

function reloadStatus(): void {
  const stamp = readStatus()
  if (stamp) receiveStatus(stamp)
  updatePill()
  updateLive()
}

function onStorage(event: StorageEvent): void {
  if ((event.key === LEADERBOARD_KEY || event.key === null) && leaderboard.isPersistent) reloadSnapshot()
  if (event.key === STATUS_KEY || event.key === null) reloadStatus()
  if (event.key === LIVE_KEY || event.key === null) reloadLive()
}

function dispose(): void {
  if (!active) return
  active = false
  if (refreshTimer !== null) window.clearInterval(refreshTimer)
  refreshTimer = null
  channel?.close()
  channel = null
  window.removeEventListener('storage', onStorage)
}

function initialize(): void {
  if (active) return
  active = true
  channel = openChannel((message) => {
    if (message.type === 'live') feed.receive(message.live)
    else if (message.type === 'state') {
      receiveStatus(message.stamp)
      show(message.snapshot)
      updatePill()
    } else return
    updateLive()
  })
  window.addEventListener('storage', onStorage)
  reloadSnapshot()
  reloadStatus()
  reloadLive()
  // A new day starts an empty board.
  refreshTimer = window.setInterval(() => {
    if (snapshot.date !== leaderboard.today) reloadSnapshot()
    updatePill()
    updateLive()
  }, 500)
  channel?.postMessage({ type: 'hello' })
}

window.addEventListener('pagehide', dispose)
window.addEventListener('pageshow', initialize)
initialize()
