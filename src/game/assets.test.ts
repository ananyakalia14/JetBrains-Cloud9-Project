import { describe, expect, it, vi } from 'vitest'
import { GameAssets, spriteSource } from './assets'
import { GameEngine } from './gameEngine'
import { GameRenderer, VIEW_HEIGHT, VIEW_WIDTH } from './renderer'

const picture = (naturalWidth: number, naturalHeight: number) => ({ naturalWidth, naturalHeight }) as HTMLImageElement

/** Application sources and page files, read as text. */
const SOURCES = import.meta.glob(['../**/*.ts', '!../**/*.test.ts', '../../index.html', '../../public/manifest.webmanifest'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>
const PUBLIC_FILES = Object.keys(import.meta.glob('../../public/**/*')).map((path) => path.replace('../../public', ''))

describe('local asset urls', () => {
  it('names only files that exist in public/', () => {
    const urls = Object.values(SOURCES).flatMap((text) =>
      [...text.matchAll(/['"](\/(?!src\/)[\w./-]+\.(?:png|jpg|svg|tflite|wasm|js|webmanifest))['"]/g)].map(([, url]) => url),
    )

    expect(urls).toContain('/assets/cover_pillar.png')
    expect(urls).toContain('/models/blaze_face_short_range.tflite')
    expect(urls.filter((url) => !PUBLIC_FILES.includes(url))).toEqual([])
  })

  it('ships only the vision runtime that the detector loads', () => {
    // FilesetResolver.forVisionTasks('/wasm') asks for these two on both the GPU and the CPU delegate.
    expect(PUBLIC_FILES.filter((path) => path.startsWith('/wasm/')).sort()).toEqual([
      '/wasm/vision_wasm_internal.js',
      '/wasm/vision_wasm_internal.wasm',
    ])
  })
})

describe('studio assets', () => {
  it('loads only local files and keeps the rest when one is missing or broken', async () => {
    const urls: string[] = []
    const assets = new GameAssets()
    await assets.preload(async (url) => {
      urls.push(url)
      if (url.includes('decoy')) throw new Error('decode failed')
      return picture(1024, 1024)
    })

    expect(urls).toHaveLength(4)
    expect(urls.every((url) => url.startsWith('/assets/'))).toBe(true)
    expect(assets.sprite('decoy')).toBeNull()
    expect(assets.sprite('cover')).not.toBeNull()
    expect(assets.sprite('hostile')).not.toBeNull()
  })

  it('stops waiting for a stalled image and still uses it when it arrives', async () => {
    let arrive: (image: HTMLImageElement) => void = () => undefined
    const assets = new GameAssets()
    await assets.preload((url) => (url.includes('cover') ? new Promise((resolve) => (arrive = resolve)) : Promise.resolve(null)), 5)
    expect(assets.sprite('cover')).toBeNull()

    arrive(picture(832, 1248))
    await vi.waitFor(() => expect(assets.sprite('cover')).not.toBeNull())
  })

  it('crops each sprite to its painted area at any resolution', () => {
    const full = spriteSource('hostile', 1024, 1024)
    const half = spriteSource('hostile', 512, 512)
    expect(full.x).toBeCloseTo(71)
    expect(full.width / full.height).toBeCloseTo(half.width / half.height)
    expect(half.width * 2).toBeCloseTo(full.width)
  })

  it('renders a round with or without the images', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 })
    const drawImage = vi.fn()
    const gradient = { addColorStop: () => undefined }
    const context = new Proxy({ drawImage } as Record<string | symbol, unknown>, {
      get: (values, key) => values[key] ?? (() => gradient),
      set: (values, key, value) => {
        values[key] = value
        return true
      },
    })
    const canvas = { getContext: () => context, clientWidth: VIEW_WIDTH, clientHeight: VIEW_HEIGHT, width: 0, height: 0 } as unknown as HTMLCanvasElement
    const engine = new GameEngine({ autoSpawn: false })
    engine.startRound(0)
    for (const kind of ['HOSTILE', 'ARMORED', 'DECOY'] as const) engine.spawn(kind, kind === 'DECOY' ? 'RIGHT' : 'LEFT', 0)
    const view = { now: 100, engine, stance: 'LEFT', video: null, pointer: null } as const

    new GameRenderer(canvas).draw(view)
    expect(drawImage).not.toHaveBeenCalled()

    const assets = new GameAssets()
    await assets.preload(async () => picture(1024, 1024))
    new GameRenderer(canvas, assets).draw(view)
    // Three drones and the cover.
    expect(drawImage).toHaveBeenCalledTimes(4)
    vi.unstubAllGlobals()
  })
})
