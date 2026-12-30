import type { GameState } from './gameEngine'

export type GlobalShortcut = 'STAFF' | 'MUTE' | 'FLIP' | 'REPLAY' | 'MENU'

export interface ShortcutInput {
  readonly key: string
  readonly code: string
  readonly ctrlKey?: boolean
  readonly shiftKey?: boolean
  readonly metaKey?: boolean
  readonly altKey?: boolean
  readonly isEditable?: boolean
  readonly state: GameState
}

export function isTextEntryTarget(target: { readonly tagName?: string; readonly isContentEditable?: boolean } | null): boolean {
  if (!target) return false
  return target.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName?.toUpperCase() ?? '')
}

export function resolveGlobalShortcut(input: ShortcutInput): GlobalShortcut | null {
  const key = input.key.toLowerCase()
  if (input.isEditable && key !== 'escape') return null
  if (input.ctrlKey && input.shiftKey && input.code === 'KeyS' && !input.metaKey && !input.altKey) return 'STAFF'
  if (input.ctrlKey || input.shiftKey || input.metaKey || input.altKey) return null
  if (key === 'm') return 'MUTE'
  if (key === 'f') return 'FLIP'
  if (key === 'r' && input.state === 'RESULTS') return 'REPLAY'
  if (key === 'escape') return 'MENU'
  return null
}