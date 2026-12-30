import { describe, expect, it } from 'vitest'
import { isTextEntryTarget, resolveGlobalShortcut } from './keyboardShortcuts'

const shortcut = (key: string, state: 'IDLE' | 'CALIBRATING' | 'PLAYING' | 'RESULTS', isEditable = false) =>
  resolveGlobalShortcut({ key, code: `Key${key.toUpperCase()}`, state, isEditable })

describe('global booth shortcuts', () => {
  it('maps mute and camera flip outside text-entry controls', () => {
    expect(shortcut('m', 'IDLE')).toBe('MUTE')
    expect(shortcut('f', 'PLAYING')).toBe('FLIP')
    expect(shortcut('m', 'IDLE', true)).toBeNull()
    expect(shortcut('f', 'IDLE', true)).toBeNull()
  })

  it('restarts replay only from Results and keeps staff shortcut distinct', () => {
    expect(shortcut('r', 'RESULTS')).toBe('REPLAY')
    expect(shortcut('r', 'PLAYING')).toBeNull()
    expect(resolveGlobalShortcut({ key: 's', code: 'KeyS', ctrlKey: true, shiftKey: true, state: 'IDLE' })).toBe('STAFF')
    expect(resolveGlobalShortcut({ key: 's', code: 'KeyS', ctrlKey: true, shiftKey: true, isEditable: true, state: 'IDLE' })).toBeNull()
  })

  it('recognizes text-entry elements while leaving ordinary buttons unaffected', () => {
    expect(isTextEntryTarget({ tagName: 'input' })).toBe(true)
    expect(isTextEntryTarget({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isTextEntryTarget({ isContentEditable: true })).toBe(true)
    expect(isTextEntryTarget({ tagName: 'BUTTON' })).toBe(false)
  })
})