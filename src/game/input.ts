import type { LeanState } from '../vision/leanMath'

const KEY_STANCES: Readonly<Record<string, LeanState>> = {
  a: 'LEFT',
  arrowleft: 'LEFT',
  d: 'RIGHT',
  arrowright: 'RIGHT',
}

/** Tracks held keys in press order and can be cleared at every screen/round boundary. */
export class HeldLeanKeys {
  private readonly held: string[] = []

  press(key: string): boolean {
    if (!(key in KEY_STANCES) || this.held.includes(key)) return false
    this.held.push(key)
    return true
  }

  release(key: string): boolean {
    const index = this.held.indexOf(key)
    if (index < 0) return false
    this.held.splice(index, 1)
    return true
  }

  clear(): void {
    this.held.length = 0
  }

  get stance(): LeanState | null {
    const key = this.held.at(-1)
    return key ? KEY_STANCES[key] : null
  }
}