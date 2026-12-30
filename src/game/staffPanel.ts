import type { GameState } from './gameEngine'
import type { Leaderboard } from './leaderboard'
import { sanitizeInitials } from './results'

const CONFIRM_MS = 4000
const RESET_LABEL = 'Reset Today’s Board'

export interface StaffPanel {
  readonly isOpen: boolean
  open(): void
  close(): void
}

export const canOpenStaffPanel = (state: GameState): boolean => state === 'IDLE' || state === 'RESULTS'

function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Booth staff controls. `onChange` runs after anything that alters the board. */
export function createStaffPanel(leaderboard: Leaderboard, onChange: () => void): StaffPanel {
  const dialog = document.createElement('dialog')
  dialog.className = 'staff-panel'
  dialog.innerHTML = `
    <h2>Booth Staff Panel</h2>
    <button id="staff-board" type="button">Open Live Display (?board)</button>
    <form id="staff-pro" autocomplete="off">
      <label>Pro initials <input id="staff-pro-name" maxlength="3" required /></label>
      <label>Score <input id="staff-pro-score" type="number" min="0" step="1" required /></label>
      <button type="submit">Set Pro Benchmark</button>
      <button id="staff-pro-clear" type="button">Clear</button>
    </form>
    <button id="staff-export" type="button">Export Today’s CSV</button>
    <div class="staff-row">
      <button id="staff-reset" class="danger" type="button">${RESET_LABEL}</button>
      <button id="staff-undo" type="button">Undo Last Reset</button>
    </div>
    <p id="staff-message" role="status"></p>
    <button id="staff-close" type="button">Close</button>
  `
  document.body.append(dialog)

  const element = <T extends HTMLElement>(id: string): T => dialog.querySelector<T>(`#${id}`)!
  const proName = element<HTMLInputElement>('staff-pro-name')
  const proScore = element<HTMLInputElement>('staff-pro-score')
  const resetButton = element<HTMLButtonElement>('staff-reset')
  const undoButton = element<HTMLButtonElement>('staff-undo')
  const message = element('staff-message')
  let confirmTimer: number | null = null

  function disarmReset(): void {
    if (confirmTimer !== null) window.clearTimeout(confirmTimer)
    confirmTimer = null
    resetButton.textContent = RESET_LABEL
  }

  function report(text: string): void {
    const storageNote = leaderboard.isPersistent ? '' : ' Storage is blocked: scores last only until this tab closes.'
    message.textContent = text + storageNote
    undoButton.disabled = !leaderboard.canRestore
  }

  function changed(text: string): void {
    report(text)
    onChange()
  }

  element('staff-board').addEventListener('click', () => {
    const url = new URL('?board', window.location.href)
    const opened = window.open(url, 'lean-and-clear-board', 'popup,width=1280,height=720')
    report(opened ? 'Live display opened. Drag it to the second monitor.' : 'Pop-up blocked. Allow pop-ups for this site.')
  })
  proName.addEventListener('input', () => {
    proName.value = sanitizeInitials(proName.value)
  })
  element('staff-pro').addEventListener('submit', (event) => {
    event.preventDefault()
    const pro = leaderboard.setProBenchmark(proName.value, proScore.valueAsNumber)
    if (pro) changed(`Pro benchmark set: ${pro.initials} ${pro.score}.`)
    else report('Enter initials and a score of 0 or more.')
  })
  element('staff-pro-clear').addEventListener('click', () => {
    leaderboard.clearProBenchmark()
    proName.value = ''
    proScore.value = ''
    changed('Pro benchmark cleared.')
  })
  element('staff-export').addEventListener('click', () => {
    downloadCsv(leaderboard.exportCsv(), `lean-and-clear-${leaderboard.today}.csv`)
    report(`Exported ${leaderboard.getTopToday().length} scores.`)
  })
  resetButton.addEventListener('click', (event) => {
    // The second half of a double-click is not a confirmation.
    if (event.detail > 1) return
    if (confirmTimer === null) {
      resetButton.textContent = 'Click again to confirm reset'
      confirmTimer = window.setTimeout(disarmReset, CONFIRM_MS)
      return
    }
    disarmReset()
    changed(`Removed ${leaderboard.clearToday()} scores from today’s board.`)
  })
  undoButton.addEventListener('click', () => changed(`Restored ${leaderboard.restoreLastCleared()} scores.`))
  element('staff-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', disarmReset)

  return {
    get isOpen() {
      return dialog.open
    },
    open() {
      if (dialog.open) return
      const pro = leaderboard.getProBenchmark()
      proName.value = pro?.initials ?? ''
      proScore.value = pro ? String(pro.score) : ''
      report('')
      dialog.showModal()
    },
    close: () => dialog.close(),
  }
}
