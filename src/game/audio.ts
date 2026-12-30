import { pulseBeat } from './effects'
import type { Lane } from './gameEngine'

interface Tone {
  readonly from: number
  readonly to?: number
  readonly duration: number
  readonly type?: OscillatorType
  readonly gain?: number
  readonly delay?: number
  readonly pan?: number
  /** Seconds to reach full gain. */
  readonly attack?: number
  readonly lowpass?: number
}

/** How far ahead of its beat the pulse is scheduled, in seconds. */
const PULSE_LOOKAHEAD = 0.1

const lanePan = (lane: Lane): number => (lane === 'LEFT' ? -0.85 : 0.85)

/** Procedural Web Audio SFX. Nothing is loaded from disk or network. */
export class GameAudio {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private isMuted = false
  private isPulseOn = true
  private nextBeatAt: number | null = null
  private readonly charges = new Map<number, AudioScheduledSourceNode[]>()

  get muted(): boolean {
    return this.isMuted
  }

  /** Browsers only allow audio to start from a user gesture. */
  unlock(): void {
    let created: AudioContext | null = null
    try {
      if (!this.context) {
        if (typeof AudioContext === 'undefined') return
        created = new AudioContext()
        this.context = created
        this.master = this.context.createGain()
        this.master.gain.value = this.isMuted ? 0 : 0.6
        this.master.connect(this.context.destination)
      }
      if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined)
    } catch {
      if (created && created.state !== 'closed') void created.close().catch(() => undefined)
      this.context = null
      this.master = null
    }
  }

  close(): void {
    const context = this.context
    this.context = null
    this.master = null
    this.noiseBuffer = null
    this.nextBeatAt = null
    this.charges.clear()
    if (context && context.state !== 'closed') void context.close().catch(() => undefined)
  }

  toggleMute(): boolean {
    this.isMuted = !this.isMuted
    try {
      if (this.master) this.master.gain.value = this.isMuted ? 0 : 0.6
    } catch {
      this.close()
    }
    return this.isMuted
  }

  lean(lane: Lane | null): void {
    this.noise(0.12, 0.12, 650, 3100, lane ? lanePan(lane) : 0)
  }

  spawn(lane: Lane): void {
    this.tone({ from: 930, to: 760, duration: 0.055, type: 'sine', gain: 0.075, pan: lanePan(lane), attack: 0.004 })
  }

  /** Two short, panned lock ticks at the end of the charge; both cancel when the threat is cleared. */
  charge(id: number, lane: Lane, durationMs: number): void {
    this.stopCharge(id)
    if (durationMs <= 0) return

    const pan = lanePan(lane)
    const warningStart = Math.max(0, durationMs - 300) / 1000
    const sources = [
      this.tone({ from: 1560, to: 1320, duration: 0.045, type: 'square', gain: 0.085, delay: warningStart, attack: 0.002, pan }),
      this.tone({ from: 2060, to: 1740, duration: 0.05, type: 'square', gain: 0.085, delay: warningStart + 0.13, attack: 0.002, pan }),
    ].filter((source) => source !== null)
    if (sources.length > 0) this.charges.set(id, sources)
  }

  stopCharge(id: number): void {
    for (const source of this.charges.get(id) ?? []) {
      try {
        source.stop()
      } catch {
        // Already finished or the context is gone.
      }
    }
    this.charges.delete(id)
  }

  stopAllCharges(): void {
    for (const id of [...this.charges.keys()]) this.stopCharge(id)
  }

  tag(streak: number, lane?: Lane): void {
    const pitch = 660 * 2 ** (Math.min(streak - 1, 12) / 12)
    const pan = lane ? lanePan(lane) : 0
    this.tone({ from: pitch * 1.18, to: pitch * 0.92, duration: 0.08, type: 'square', gain: 0.2, pan, attack: 0.002 })
    this.tone({ from: pitch * 1.8, to: pitch * 1.42, duration: 0.16, type: 'triangle', gain: 0.13, delay: 0.035, pan, attack: 0.008 })
    this.noise(0.035, 0.13, 4200, 7200, pan, 0.002, 'highpass')
  }

  shieldCrack(lane?: Lane): void {
    const pan = lane ? lanePan(lane) : 0
    this.noise(0.075, 0.22, 4700, 1700, pan, 0, 'highpass')
    this.tone({ from: 1040, to: 460, duration: 0.075, type: 'square', gain: 0.12, pan, attack: 0.002 })
  }

  togglePulse(): boolean {
    this.isPulseOn = !this.isPulseOn
    return this.isPulseOn
  }

  /** Call every frame of a round. Beats are queued one at a time, so it can be stopped at any point. */
  pulse(timeRemainingMs: number): void {
    const context = this.context
    if (!context || context.state !== 'running' || this.isMuted || !this.isPulseOn || timeRemainingMs <= 0) {
      this.stopPulse()
      return
    }

    const now = context.currentTime
    if (this.nextBeatAt !== null && now + PULSE_LOOKAHEAD < this.nextBeatAt) return

    const beat = pulseBeat(timeRemainingMs)
    const interval = beat.intervalMs / 1000
    // After a stall (hidden tab), restart the grid instead of replaying the missed beats.
    const start = this.nextBeatAt === null || now - this.nextBeatAt > interval ? now : Math.max(now, this.nextBeatAt)
    const delay = start - now
    this.nextBeatAt = start + interval

    // Heartbeat: lub-dub.
    this.tone({ from: 95, to: 45, duration: 0.16, gain: beat.level * 1.4, delay, lowpass: 240 })
    this.tone({ from: 80, to: 40, duration: 0.14, gain: beat.level, delay: delay + 0.17, lowpass: 240 })
    if (beat.hat) {
      for (const offset of [0, interval / 2]) this.noise(0.035, 0.07, 8000, 8000, 0, delay + offset, 'highpass')
    }
    if (beat.tension > 0) {
      // A steady low swell. It must not rise in pitch, or it reads as a siren.
      this.tone({ from: 55, duration: interval, type: 'triangle', gain: 0.03 + 0.13 * beat.tension, delay, attack: interval * 0.6, lowpass: 200 })
    }
  }

  stopPulse(): void {
    this.nextBeatAt = null
  }

  /** Low, muffled buzz for a wrong target. */
  decoy(lane?: Lane): void {
    const pan = lane ? lanePan(lane) : 0
    this.tone({ from: 128, to: 104, duration: 0.24, type: 'sawtooth', gain: 0.2, pan, lowpass: 420 })
    this.tone({ from: 134, to: 109, duration: 0.24, type: 'square', gain: 0.09, pan, lowpass: 420 })
  }

  damage(): void {
    this.tone({ from: 96, to: 42, duration: 0.19, gain: 0.38, lowpass: 150, attack: 0.004 })
    this.noise(0.085, 0.16, 420, 120, 0, 0, 'lowpass')
  }

  fanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((note, index) => {
      this.tone({ from: note, duration: index === notes.length - 1 ? 0.6 : 0.16, type: 'triangle', gain: 0.3, delay: index * 0.13 })
    })
  }

  private tone({ from, to = from, duration, type = 'sine', gain = 0.2, delay = 0, pan = 0, attack, lowpass }: Tone): AudioScheduledSourceNode | null {
    const context = this.context
    // Sounds queued on a still-locked context would all play at once when it unlocks.
    if (!context || context.state !== 'running' || this.isMuted) return null

    try {
      const start = context.currentTime + delay
      const oscillator = context.createOscillator()
      oscillator.type = type
      oscillator.frequency.setValueAtTime(from, start)
      oscillator.frequency.exponentialRampToValueAtTime(to, start + duration)
      let output: AudioNode = oscillator
      if (lowpass !== undefined) {
        const filter = context.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.setValueAtTime(lowpass, start)
        oscillator.connect(filter)
        output = filter
      }
      this.play(oscillator, start, duration, gain, pan, output, attack)
      return oscillator
    } catch {
      // Audio hardware may disappear while a round is running; gameplay must continue.
      return null
    }
  }

  private noise(
    duration: number,
    gain: number,
    from: number,
    to: number,
    pan: number,
    delay = 0,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const context = this.context
    if (!context || context.state !== 'running' || this.isMuted) return

    try {
      if (!this.noiseBuffer) {
        this.noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate)
        const samples = this.noiseBuffer.getChannelData(0)
        for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1
      }

      const start = context.currentTime + delay
      const source = context.createBufferSource()
      source.buffer = this.noiseBuffer
      const filter = context.createBiquadFilter()
      filter.type = type
      filter.frequency.setValueAtTime(from, start)
      filter.frequency.exponentialRampToValueAtTime(to, start + duration)
      source.connect(filter)
      this.play(source, start, duration, gain, pan, filter)
    } catch {
      // Audio hardware may disappear while a round is running; gameplay must continue.
    }
  }

  private play(
    source: AudioScheduledSourceNode,
    start: number,
    duration: number,
    gain: number,
    pan: number,
    output: AudioNode = source,
    attack = 0.01,
  ): void {
    const context = this.context
    const master = this.master
    if (!context || !master) return

    try {
      const envelope = context.createGain()
      envelope.gain.setValueAtTime(0.0001, start)
      envelope.gain.exponentialRampToValueAtTime(gain, start + Math.min(attack, duration * 0.9))
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration)

      const panner = context.createStereoPanner()
      panner.pan.value = pan

      output.connect(envelope).connect(panner).connect(master)
      source.onended = () => {
        source.disconnect()
        if (output !== source) output.disconnect()
        envelope.disconnect()
        panner.disconnect()
      }
      source.start(start)
      source.stop(start + duration + 0.02)
    } catch {
      source.disconnect()
      if (output !== source) output.disconnect()
    }
  }
}
