import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision'
import { DROPOUT_GRACE_MS, EmaSmoother, selectLargestFace } from './leanMath'
import { lightingWarningFromLuma, type LightingWarning } from './lighting'

export interface LeanTrackerFrame {
  readonly position: number | null
  readonly faceCount: number
  readonly timestamp: number
  readonly lighting?: LightingWarning | null
  readonly error?: string
}

export type LeanTrackerListener = (frame: LeanTrackerFrame) => void

type Delegate = 'GPU' | 'CPU'
type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

const createDetector = (vision: VisionFileset, delegate: Delegate): Promise<FaceDetector> =>
  FaceDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.55,
  })

export class LeanTracker {
  private detector: FaceDetector | null = null
  private vision: VisionFileset | null = null
  private delegate: Delegate = 'GPU'
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private onFrame: LeanTrackerListener | null = null
  private animationFrame: number | null = null
  private lastVideoTime = -1
  private lastSeenAt = 0
  private lastVideoFrameAt = 0
  private generation = 0
  private trackListeners: Array<{ track: MediaStreamTrack; listener: EventListener }> = []
  private readonly smoother = new EmaSmoother()
  private lightingCanvas: HTMLCanvasElement | null = null
  private lightingContext: CanvasRenderingContext2D | null = null
  private lastLightingSampleAt = -Infinity
  private lightingWarning: LightingWarning | null = null

  async start(video: HTMLVideoElement, onFrame: LeanTrackerListener): Promise<void> {
    this.stop()
    const generation = this.generation

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not provide webcam access. Keyboard controls remain available.')
    }

    this.video = video
    this.onFrame = onFrame
    this.lightingCanvas = null
    this.lightingContext = null
    this.lastLightingSampleAt = -Infinity
    this.lightingWarning = null

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 30 },
        },
      })
      if (!this.isCurrent(generation)) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      this.stream = stream
      for (const track of stream.getVideoTracks()) {
        const listener: EventListener = () => this.failSession(generation, 'Camera disconnected or permission was revoked.')
        track.addEventListener('ended', listener)
        this.trackListeners.push({ track, listener })
      }
      video.srcObject = stream
      await video.play()
      if (!this.isCurrent(generation)) return

      this.vision = await FilesetResolver.forVisionTasks('/wasm')
      if (!this.isCurrent(generation)) return
      try {
        this.delegate = 'GPU'
        const detector = await createDetector(this.vision, this.delegate)
        if (!this.isCurrent(generation)) return detector.close()
        this.detector = detector
      } catch {
        if (!this.isCurrent(generation)) return
        this.delegate = 'CPU'
        const detector = await createDetector(this.vision, this.delegate)
        if (!this.isCurrent(generation)) return detector.close()
        this.detector = detector
      }

      this.smoother.reset()
      this.lastVideoTime = -1
      this.lastSeenAt = 0
      this.lastVideoFrameAt = performance.now()
      this.animationFrame = requestAnimationFrame(this.processFrame)
    } catch (error) {
      if (this.isCurrent(generation)) this.stop()
      else return
      throw error
    }
  }

  stop(): void {
    this.generation += 1
    if (this.animationFrame !== null) cancelAnimationFrame(this.animationFrame)
    this.animationFrame = null
    try {
      this.detector?.close()
    } catch {
      // Teardown must continue even when a browser/GPU delegate has already failed.
    }
    this.detector = null
    this.vision = null

    if (this.video?.srcObject === this.stream) this.video.srcObject = null
    for (const { track, listener } of this.trackListeners) track.removeEventListener('ended', listener)
    this.trackListeners = []
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.video = null
    this.onFrame = null
    this.lastVideoTime = -1
    this.lightingCanvas = null
    this.lightingContext = null
    this.lastLightingSampleAt = -Infinity
    this.lightingWarning = null
  }

  private isCurrent(generation: number): boolean {
    return this.generation === generation
  }

  private failSession(generation: number, error: string): void {
    if (!this.isCurrent(generation)) return
    this.onFrame?.({ position: null, faceCount: 0, timestamp: performance.now(), error })
    this.stop()
  }

  private readonly processFrame = (timestamp: number): void => {
    const video = this.video
    const detector = this.detector

    if (!video || !detector) return

    if (this.stream?.getVideoTracks().some((track) => track.readyState === 'ended')) {
      this.failSession(this.generation, 'Camera disconnected or permission was revoked.')
      return
    }

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) this.sampleLighting(video, timestamp)

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== this.lastVideoTime) {
      let detections
      try {
        detections = detector.detectForVideo(video, timestamp).detections
      } catch (error) {
        // Some GPUs accept the delegate at load time and only fail on the first inference.
        if (this.delegate === 'CPU') {
          this.failSession(this.generation, 'Camera tracking stopped. Keyboard controls remain available.')
          return
        }
        else {
          void this.fallBackToCpu(detector)
          return
        }
      }

      this.lastVideoFrameAt = timestamp
      if (detections) {
        const selectedIndex = selectLargestFace(detections)
        const box = selectedIndex === null ? undefined : detections[selectedIndex]?.boundingBox
        let position: number | null = null

        if (box) {
          // Do not blend a re-acquired face with a stale position.
          if (timestamp - this.lastSeenAt > DROPOUT_GRACE_MS) this.smoother.reset()
          this.lastSeenAt = timestamp
          position = this.smoother.update((box.originX + box.width / 2) / video.videoWidth)
        }

        this.onFrame?.({ position, faceCount: detections.length, timestamp, lighting: this.lightingWarning })
      }
      this.lastVideoTime = video.currentTime
    } else if (timestamp - this.lastVideoFrameAt > 1500) {
      this.failSession(this.generation, 'Camera video stalled. Keyboard controls remain available.')
      return
    }

    this.animationFrame = requestAnimationFrame(this.processFrame)
  }

  private sampleLighting(video: HTMLVideoElement, timestamp: number): void {
    if (timestamp - this.lastLightingSampleAt < 500) return
    this.lastLightingSampleAt = timestamp
    if (!this.lightingCanvas && typeof document !== 'undefined') {
      this.lightingCanvas = document.createElement('canvas')
      this.lightingCanvas.width = 32
      this.lightingCanvas.height = 24
      this.lightingContext = this.lightingCanvas.getContext('2d', { willReadFrequently: true })
    }
    const canvas = this.lightingCanvas
    const context = this.lightingContext
    if (!canvas || !context || video.videoWidth === 0 || video.videoHeight === 0) return

    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
      let totalLuma = 0
      for (let index = 0; index < pixels.length; index += 4) {
        totalLuma += 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]
      }
      this.lightingWarning = lightingWarningFromLuma(totalLuma / (pixels.length / 4))
    } catch {
      // Camera sampling is advisory; it must never interrupt the detector or round.
    }
  }

  private async fallBackToCpu(failed: FaceDetector): Promise<void> {
    const generation = this.generation
    const vision = this.vision
    if (!vision) return

    this.delegate = 'CPU'
    try {
      const detector = await createDetector(vision, this.delegate)
      // The tracker was stopped or restarted while the CPU detector was loading.
      if (!this.isCurrent(generation) || this.detector !== failed) return detector.close()

      failed.close()
      this.detector = detector
      this.animationFrame = requestAnimationFrame(this.processFrame)
    } catch (error) {
      console.error(error)
      this.failSession(generation, 'Camera tracking is unavailable. Keyboard controls remain available.')
    }
  }
}
