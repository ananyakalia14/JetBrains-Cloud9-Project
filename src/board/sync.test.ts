import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPublisher, openChannel, readStatus, STATUS_KEY } from './sync'
import { Leaderboard } from '../game/leaderboard'

describe('booth channel lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('closes the publisher channel and safely reopens it after page restoration', () => {
    const instances: Array<{ messages: unknown[]; closed: boolean }> = []
    class FakeChannel extends EventTarget {
      readonly messages: unknown[] = []
      closed = false
      constructor(_name: string) {
        super()
        instances.push(this)
      }
      postMessage(message: unknown) {
        this.messages.push(message)
      }
      close() {
        this.closed = true
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    const publisher = createPublisher(new Leaderboard({ storage: null, now: () => 1000 }))

    publisher('IN_PROGRESS')
    expect(instances).toHaveLength(1)
    expect(instances[0].messages.at(-1)).toMatchObject({ type: 'state', stamp: { status: 'IN_PROGRESS' } })
    publisher.close()
    expect(instances[0].closed).toBe(true)

    publisher('READY')
    expect(instances).toHaveLength(2)
    expect(instances[1].messages.at(-1)).toMatchObject({ type: 'state', stamp: { status: 'READY' } })
  })

  it('falls back cleanly if BroadcastChannel construction is unavailable', () => {
    vi.stubGlobal('BroadcastChannel', class {
      constructor() {
        throw new Error('not supported')
      }
    })
    expect(openChannel(vi.fn())).toBeNull()
  })

  it('rejects invalid stored status values', () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === STATUS_KEY ? '{"status":"REMOTE","at":1}' : null) })
    expect(readStatus()).toBeNull()
  })
})