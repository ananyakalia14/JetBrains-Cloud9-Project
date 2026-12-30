import type { PlayMode } from './leaderboard'

export const ROUND_PROMPT_MS = 6000

export interface RoundPrompt {
  readonly move: string
  readonly fire: string
}

/** The one instruction a first-time player needs, until they have fired or found their feet. */
export function roundPrompt(mode: PlayMode, elapsedMs: number, hasFired: boolean): RoundPrompt | null {
  if (hasFired || elapsedMs >= ROUND_PROMPT_MS) return null
  return { move: mode === 'keyboard' ? 'HOLD A OR D' : 'LEAN OUT', fire: 'CLICK THE RED DRONES' }
}
