import type { Lane } from './gameEngine'

interface Tone {
  readonly from: number
  readonly to?: number
  readonly duration: number
  readonly type?: OscillatorType
  readonly gain?: number
  readonly delay?: number
  readonly pan?: number
}

const lanePan = (lane: Lane): number => (lane === 'LEFT' ? -0.7 : 0.7)

/** Procedural Web Audio SFX. Nothing is loaded from disk or network. */
export class GameAudio {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private isMuted = false

  get muted(): boolean {
    return this.isMuted
  }

  /** Browsers only allow audio to start from a user gesture. */
  unlock(): void {
    if (!this.context) {
      if (typeof AudioContext === 'undefined') return
      this.context = new AudioContext()
      this.master = this.context.createGain()
      this.master.gain.value = this.isMuted ? 0 : 0.6
      this.master.connect(this.context.destination)
    }
    if (this.context.state === 'suspended') void this.context.resume()
  }

  toggleMute(): boolean {
    this.isMuted = !this.isMuted
    if (this.master) this.master.gain.value = this.isMuted ? 0 : 0.6
    return this.isMuted
  }

  lean(lane: Lane | null): void {
    this.noise(0.16, 0.22, 500, 2600, lane ? lanePan(lane) : 0)
  }

  spawn(lane: Lane): void {
    const pan = lanePan(lane)
    this.tone({ from: 880, duration: 0.06, type: 'square', gain: 0.08, pan })
    this.tone({ from: 1175, duration: 0.08, type: 'square', gain: 0.08, delay: 0.08, pan })
  }

  tag(streak: number): void {
    const pitch = 660 * 2 ** (Math.min(streak - 1, 12) / 12)
    this.tone({ from: pitch, duration: 0.18, type: 'triangle', gain: 0.35 })
    this.tone({ from: pitch * 1.5, duration: 0.24, gain: 0.22, delay: 0.05 })
  }

  decoy(): void {
    this.tone({ from: 150, to: 110, duration: 0.32, type: 'sawtooth', gain: 0.25 })
    this.tone({ from: 158, to: 116, duration: 0.32, type: 'square', gain: 0.12 })
  }

  damage(): void {
    this.tone({ from: 140, to: 38, duration: 0.35, gain: 0.7 })
    this.noise(0.22, 0.4, 900, 120, 0)
  }

  fanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((note, index) => {
      this.tone({ from: note, duration: index === notes.length - 1 ? 0.6 : 0.16, type: 'triangle', gain: 0.3, delay: index * 0.13 })
    })
  }

  private tone({ from, to = from, duration, type = 'sine', gain = 0.2, delay = 0, pan = 0 }: Tone): void {
    const context = this.context
    if (!context || this.isMuted) return

    const start = context.currentTime + delay
    const oscillator = context.createOscillator()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(from, start)
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration)
    this.play(oscillator, start, duration, gain, pan)
  }

  private noise(duration: number, gain: number, from: number, to: number, pan: number): void {
    const context = this.context
    if (!context || this.isMuted) return

    if (!this.noiseBuffer) {
      this.noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate)
      const samples = this.noiseBuffer.getChannelData(0)
      for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1
    }

    const start = context.currentTime
    const source = context.createBufferSource()
    source.buffer = this.noiseBuffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(from, start)
    filter.frequency.exponentialRampToValueAtTime(to, start + duration)
    source.connect(filter)
    this.play(source, start, duration, gain, pan, filter)
  }

  private play(
    source: AudioScheduledSourceNode,
    start: number,
    duration: number,
    gain: number,
    pan: number,
    output: AudioNode = source,
  ): void {
    const context = this.context!
    const envelope = context.createGain()
    envelope.gain.setValueAtTime(0.0001, start)
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.01)
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration)

    const panner = context.createStereoPanner()
    panner.pan.value = pan

    output.connect(envelope).connect(panner).connect(this.master!)
    source.start(start)
    source.stop(start + duration + 0.02)
  }
}
