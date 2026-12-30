/** Local studio renders. Anything that fails to load is drawn procedurally by the renderer instead. */
export type SpriteName = 'cover' | 'hostile' | 'armored' | 'decoy'

export interface SourceRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Sprite {
  readonly image: HTMLImageElement
  readonly source: SourceRect
}

export type ImageLoader = (url: string) => Promise<HTMLImageElement | null>

export const BACKDROP_URL = '/assets/range_bg.png'
/** The backdrop is zoomed from its top centre to push the watermark in its corner out of the picture. */
export const BACKDROP_ZOOM = 1.06
const BACKDROP_ASPECT = 16 / 9
/** A stalled image must not keep the booth on a blank screen. */
const PRELOAD_TIMEOUT_MS = 4000

/** `box` is the painted part of each file (left, top, right, bottom), as a fraction of its size. */
const SPRITES: Record<SpriteName, { readonly url: string; readonly box: readonly [number, number, number, number] }> = {
  cover: { url: '/assets/cover_pillar.png', box: [141 / 832, 84 / 1248, 691 / 832, 1165 / 1248] },
  hostile: { url: '/assets/drone_hostile.png', box: [71 / 1024, 285 / 1024, 953 / 1024, 749 / 1024] },
  armored: { url: '/assets/drone_armored.png', box: [49 / 1024, 234 / 1024, 975 / 1024, 791 / 1024] },
  decoy: { url: '/assets/drone_decoy.png', box: [33 / 1024, 20 / 1024, 991 / 1024, 1005 / 1024] },
}

export function spriteSource(name: SpriteName, width: number, height: number): SourceRect {
  const [left, top, right, bottom] = SPRITES[name].box
  return { x: left * width, y: top * height, width: (right - left) * width, height: (bottom - top) * height }
}

/** The largest 16:9 area of the image, zoomed and anchored top-centre. */
export function backdropSource(width: number, height: number): SourceRect {
  const fittedWidth = Math.min(width, height * BACKDROP_ASPECT) / BACKDROP_ZOOM
  return { x: (width - fittedWidth) / 2, y: 0, width: fittedWidth, height: fittedWidth / BACKDROP_ASPECT }
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

export class GameAssets {
  private readonly sprites = new Map<SpriteName, Sprite>()
  private backdropSprite: Sprite | null = null

  get backdrop(): Sprite | null {
    return this.backdropSprite
  }

  sprite(name: SpriteName): Sprite | null {
    return this.sprites.get(name) ?? null
  }

  /** Never rejects. A late image is still picked up after the timeout. */
  async preload(load: ImageLoader = loadImage, timeoutMs = PRELOAD_TIMEOUT_MS): Promise<void> {
    const store = async (url: string, keep: (image: HTMLImageElement) => void): Promise<void> => {
      const image = await load(url).catch(() => null)
      if (image && image.naturalWidth > 0 && image.naturalHeight > 0) keep(image)
    }
    const loads = (Object.keys(SPRITES) as SpriteName[]).map((name) =>
      store(SPRITES[name].url, (image) => {
        this.sprites.set(name, { image, source: spriteSource(name, image.naturalWidth, image.naturalHeight) })
      }),
    )
    loads.push(
      store(BACKDROP_URL, (image) => {
        this.backdropSprite = { image, source: backdropSource(image.naturalWidth, image.naturalHeight) }
      }),
    )

    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs)
    })
    await Promise.race([Promise.all(loads), timeout])
    clearTimeout(timer)
  }
}
