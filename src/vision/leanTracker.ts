import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import { EmaSmoother, selectLargestFace } from './leanMath'

export interface LeanTrackerFrame {
  readonly position: number | null
  readonly faceCount: number
  readonly timestamp: number
}

export type LeanTrackerListener = (frame: LeanTrackerFrame) => void

export class LeanTracker {
  private landmarker: FaceLandmarker | null = null
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private onFrame: LeanTrackerListener | null = null
  private animationFrame: number | null = null
  private lastVideoTime = -1
  private readonly smoother = new EmaSmoother()

  async start(video: HTMLVideoElement, onFrame: LeanTrackerListener): Promise<void> {
    this.stop()

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not provide webcam access. Keyboard controls remain available.')
    }

    this.video = video
    this.onFrame = onFrame

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
      video.srcObject = this.stream
      await video.play()

      const vision = await FilesetResolver.forVisionTasks('/wasm')
      this.landmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: '/models/face_landmarker.task' },
        runningMode: 'VIDEO',
        numFaces: 3,
      })

      this.smoother.reset()
      this.lastVideoTime = -1
      this.animationFrame = requestAnimationFrame(this.processFrame)
    } catch (error) {
      this.stop()
      throw error
    }
  }

  stop(): void {
    if (this.animationFrame !== null) cancelAnimationFrame(this.animationFrame)
    this.animationFrame = null
    this.landmarker?.close()
    this.landmarker = null

    if (this.video?.srcObject === this.stream) this.video.srcObject = null
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.video = null
    this.onFrame = null
    this.lastVideoTime = -1
  }

  private readonly processFrame = (timestamp: number): void => {
    const video = this.video
    const landmarker = this.landmarker

    if (!video || !landmarker) return

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== this.lastVideoTime) {
      const result = landmarker.detectForVideo(video, timestamp)
      const selectedIndex = selectLargestFace(result.faceLandmarks)
      const nose = selectedIndex === null ? undefined : result.faceLandmarks[selectedIndex]?.[1]

      this.onFrame?.({
        position: nose ? this.smoother.update(nose.x) : null,
        faceCount: result.faceLandmarks.length,
        timestamp,
      })
      this.lastVideoTime = video.currentTime
    }

    this.animationFrame = requestAnimationFrame(this.processFrame)
  }
}