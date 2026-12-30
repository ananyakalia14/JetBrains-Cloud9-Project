import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const visionApi = vi.hoisted(() => ({
  createFromOptions: vi.fn(),
  forVisionTasks: vi.fn(),
}))

vi.mock('@mediapipe/tasks-vision', () => ({
  FaceDetector: { createFromOptions: visionApi.createFromOptions },
  FilesetResolver: { forVisionTasks: visionApi.forVisionTasks },
}))

import { LeanTracker } from './leanTracker'

function makeTrack() {
  let state: MediaStreamTrackState = 'live'
  const track = new EventTarget() as MediaStreamTrack
  Object.defineProperty(track, 'readyState', { get: () => state })
  track.stop = vi.fn(() => {
    state = 'ended'
  })
  return { track, end: () => track.dispatchEvent(new Event('ended')) }
}

function makeStream(track: MediaStreamTrack): MediaStream {
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream
}

function makeVideo(): HTMLVideoElement {
  return {
    srcObject: null,
    play: vi.fn().mockResolvedValue(undefined),
    currentTime: 0,
    videoWidth: 640,
    readyState: 2,
  } as unknown as HTMLVideoElement
}

describe('LeanTracker lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    visionApi.forVisionTasks.mockResolvedValue({})
    visionApi.createFromOptions.mockResolvedValue({
      close: vi.fn(),
      detectForVideo: vi.fn(() => ({ detections: [] })),
    })
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 })
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => vi.unstubAllGlobals())

  it('stops a stream that resolves after startup was cancelled', async () => {
    const { track } = makeTrack()
    let resolveStream!: (stream: MediaStream) => void
    const pending = new Promise<MediaStream>((resolve) => {
      resolveStream = resolve
    })
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(pending)
    const tracker = new LeanTracker()
    const video = makeVideo()

    const start = tracker.start(video, vi.fn())
    tracker.stop()
    resolveStream(makeStream(track))
    await start

    expect(track.stop).toHaveBeenCalledOnce()
    expect(video.srcObject).toBeNull()
    expect(visionApi.forVisionTasks).not.toHaveBeenCalled()
  })

  it('reports a camera track ending and closes its detector and stream', async () => {
    const { track, end } = makeTrack()
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(makeStream(track))
    const close = vi.fn()
    visionApi.createFromOptions.mockResolvedValue({ close, detectForVideo: vi.fn(() => ({ detections: [] })) })
    const onFrame = vi.fn()
    const tracker = new LeanTracker()

    await tracker.start(makeVideo(), onFrame)
    end()

    expect(onFrame).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining('Camera disconnected') }))
    expect(close).toHaveBeenCalledOnce()
    expect(track.stop).toHaveBeenCalledOnce()
  })
})