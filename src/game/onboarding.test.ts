import { describe, expect, it } from 'vitest'
import { ROUND_PROMPT_MS, roundPrompt } from './onboarding'

describe('early-round prompt', () => {
  it('words the first action for the way the player is leaning', () => {
    expect(roundPrompt('webcam', 0, false)).toEqual({ move: 'LEAN OUT', fire: 'CLICK THE RED DRONES' })
    expect(roundPrompt('keyboard', 0, false)).toEqual({ move: 'HOLD A OR D', fire: 'CLICK THE RED DRONES' })
  })

  it('leaves after the first shot or the first few seconds', () => {
    expect(roundPrompt('webcam', 100, true)).toBeNull()
    expect(roundPrompt('webcam', ROUND_PROMPT_MS - 1, false)).not.toBeNull()
    expect(roundPrompt('webcam', ROUND_PROMPT_MS, false)).toBeNull()
  })
})
