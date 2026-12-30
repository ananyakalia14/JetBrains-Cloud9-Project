import { describe, expect, it, vi } from 'vitest'
import { BACKDROP_URL, BACKDROP_ZOOM, backdropSource, GameAssets, spriteSource } from './assets'
import { GameEngine } from './gameEngine'
import { GameRenderer, VIEW_HEIGHT, VIEW_WIDTH } from './renderer'

const picture = (naturalWidth: number, naturalHeight: number) => ({ naturalWidth, naturalHeight }) as HTMLImageElement

describe('studio assets', () => {
  it('loads only local files and keeps the rest when one is missing or broken', async () => {
    const urls: string[] = []
    const assets = new GameAssets()
    await assets.preload(async (url) => {
      urls.push(url)
      if (url === BACKDROP_URL) return null
      if (url.includes('decoy')) throw new Error('decode failed')
      return picture(1024, 1024)
    })

    expect(urls).toHaveLength(5)
    expect(urls.every((url) => url.startsWith('/assets/'))).toBe(true)
    expect(assets.backdrop).toBeNull()
    expect(assets.sprite('decoy')).toBeNull()
    expect(assets.sprite('cover')).not.toBeNull()
    expect(assets.sprite('hostile')).not.toBeNull()
  })

  it('stops waiting for a stalled image and still uses it when it arrives', async () => {
    let arrive: (image: HTMLImageElement) => void = () => undefined
    const assets = new GameAssets()
    await assets.preload((url) => (url === BACKDROP_URL ? new Promise((resolve) => (arrive = resolve)) : Promise.resolve(null)), 5)
    expect(assets.backdrop).toBeNull()

    arrive(picture(1600, 900))
    await vi.waitFor(() => expect(assets.backdrop).not.toBeNull())
  })

  it('zooms the backdrop from its top centre, cropping the bottom corners', () => {
    const source = backdropSource(1600, 900)
    expect(source.y).toBe(0)
    expect(source.x * 2 + source.width).toBeCloseTo(1600)
    expect(source.width).toBeCloseTo(1600 / BACKDROP_ZOOM)
    expect(source.height).toBeCloseTo(900 / BACKDROP_ZOOM)

    // Any other shape is cropped to 16:9, never stretched.
    const tall = backdropSource(1536, 1024)
    expect(tall.width / tall.height).toBeCloseTo(16 / 9)
    expect(tall.height).toBeLessThan(1024)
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
    // Backdrop, three drones and the cover.
    expect(drawImage).toHaveBeenCalledTimes(5)
    vi.unstubAllGlobals()
  })
})
