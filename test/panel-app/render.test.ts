import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { liftForLux, matWindow, PIXEL_PITCH_MM, renderPicture } from '../../src/lib/panel-app/render/index.js'
import { presentationOf, samePresentation } from '../../src/lib/panel-app/presentation.js'

const LANDSCAPE = { width: 2560, height: 1440 }

/** A red picture of this size. */
const red = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#c00000' } }).png().toBuffer()

async function pixels(jpeg: Buffer) {
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true })
  return { info, at: (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)] }
}

describe('the passe-partout', () => {
  it('puts the window as large as the margin allows, in the picture’s shape, centred', () => {
    const pad = Math.round(20 / PIXEL_PITCH_MM) // 74 px
    // A square picture on a wide screen: the board is wider left and right.
    expect(matWindow({ width: 100, height: 100 }, LANDSCAPE, 20)).toEqual({ x: (2560 - (1440 - 2 * pad)) / 2, y: pad, w: 1440 - 2 * pad, h: 1440 - 2 * pad })
    // A wide picture: the board is wider above and below.
    const wide = matWindow({ width: 3000, height: 1000 }, LANDSCAPE, 20)
    expect(wide).toMatchObject({ x: pad, w: 2560 - 2 * pad })
    expect(wide.h).toBe(Math.round((2560 - 2 * pad) / 3))
    expect(matWindow({ width: 100, height: 100 }, LANDSCAPE, 0)).toEqual({ x: 560, y: 0, w: 1440, h: 1440 })
  })

  it('is painted round the picture, with the window’s bevel and the board’s shadow', async () => {
    const jpeg = await renderPicture(await red(300, 300), { presentationType: 'mat', presentationConfig: { colour: 'white', margin: 20 } }, 2560, 1440)
    const { info, at } = await pixels(jpeg)
    expect(info).toMatchObject({ width: 2560, height: 1440 })
    const win = matWindow({ width: 300, height: 300 }, LANDSCAPE, 20)
    const near = (a: number[], b: number[], d = 6) => a.every((v, i) => Math.abs(v - b[i]!) <= d)
    expect(near(at(10, 10), [255, 255, 255])).toBe(true) // the board
    expect(near(at(1280, 720), [192, 0, 0], 10)).toBe(true) // the picture
    // The bevel: in shade left of the window, lit (as light as the white board) right of it.
    const left = at(win.x - 3, 720)
    expect(left[0]!).toBeLessThan(250)
    expect(left[0]!).toBeGreaterThan(200)
    expect(near(at(win.x + win.w + 3, 720), [255, 255, 255])).toBe(true)
    // The board's shadow on the picture's top edge.
    expect(at(1280, win.y + 1)[0]!).toBeLessThan(at(1280, win.y + 40)[0]! - 10)
  })

  it('takes its colour, and a black board keeps its cut visible', async () => {
    const jpeg = await renderPicture(await red(300, 300), { presentationType: 'mat', presentationConfig: { colour: 'black', margin: 20 } }, 1440, 2560)
    const { info, at } = await pixels(jpeg)
    expect(info).toMatchObject({ width: 1440, height: 2560 })
    expect(at(10, 10).every((v) => v < 8)).toBe(true)
    const win = matWindow({ width: 300, height: 300 }, { width: 1440, height: 2560 }, 20)
    expect(at(win.x + win.w + 3, 1280)[0]!).toBeGreaterThan(30) // the lit grey core
  })
})

describe('filling the screen', () => {
  it('covers it all and cuts off the overflow', async () => {
    const jpeg = await renderPicture(await red(400, 400), { presentationType: 'fill', presentationConfig: {} }, 2560, 1440)
    const { info, at } = await pixels(jpeg)
    expect(info).toMatchObject({ width: 2560, height: 1440 })
    for (const [x, y] of [
      [0, 0],
      [2559, 1439],
      [1280, 720],
    ]) {
      expect(at(x!, y!)[0]!).toBeGreaterThan(170)
      expect(at(x!, y!)[1]!).toBeLessThan(20)
    }
  })
})

describe('the panel’s copy', () => {
  const plain = (colour: string, width = 300, height = 300) => sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer()
  const mat = (colour: 'white' | 'cream' | 'grey' | 'black') => ({ presentationType: 'mat' as const, presentationConfig: { colour, margin: 20 } })
  const panel = { target: 'panel' } as const
  const INKS = [
    [0, 0, 0],
    [255, 255, 255],
    [255, 255, 0],
    [255, 0, 0],
    [0, 0, 255],
    [0, 255, 0],
  ]
  const nearestInk = (c: number[]) => INKS.reduce((best, ink) => (dist(ink, c) < dist(best, c) ? ink : best))
  const dist = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))

  it('has light parts pulled to paper white, where the view keeps the picture’s own', async () => {
    const light = await plain('#f0f0f0', 400, 400)
    const fill = { presentationType: 'fill', presentationConfig: {} } as const
    const onPanel = await pixels(await renderPicture(light, fill, 2560, 1440, panel))
    const inView = await pixels(await renderPicture(light, fill, 2560, 1440))
    expect(onPanel.at(1280, 720).every((v) => v >= 252)).toBe(true)
    expect(inView.at(1280, 720).every((v) => Math.abs(v - 240) <= 2)).toBe(true)
  })

  it('draws the board in the panel’s pure inks: cream as white with about 30 % yellow', async () => {
    const { at } = await pixels(await renderPicture(await red(300, 300), mat('cream'), 2560, 1440, panel))
    let yellow = 0
    for (let y = 20; y < 80; y++) {
      for (let x = 20; x < 80; x++) {
        const c = at(x, y)
        const ink = nearestInk(c)
        expect(dist(ink, c)).toBeLessThan(60)
        expect([INKS[1], INKS[2]]).toContainEqual(ink)
        if (ink === INKS[2]) yellow++
      }
    }
    expect(yellow / 3600).toBeGreaterThan(0.2)
    expect(yellow / 3600).toBeLessThan(0.4)
  })

  it('dots the crease round the window, and keeps the board’s shadow on a white picture', async () => {
    const { at } = await pixels(await renderPicture(await plain('#ffffff'), mat('white'), 2560, 1440, panel))
    const win = matWindow({ width: 300, height: 300 }, LANDSCAPE, 20)
    const bevel = Math.round(1440 * 0.006)
    const x = win.x + win.w - 1 + bevel // on the lit right bevel, white on a white board
    const y = 720 - ((x + 720) % 2) // a black dot of the crease, then none
    expect(at(x, y)[0]!).toBeLessThan(90)
    expect(at(x, y + 1)[0]!).toBeGreaterThan(170)
    expect(at(x - 3, y)[0]!).toBeGreaterThan(200) // the bevel itself: white
    // Graded to paper white, the picture still shows the board's shadow along its top edge.
    expect(at(1280, win.y + 1)[0]!).toBeLessThan(at(1280, win.y + 40)[0]! - 10)
  })
})

describe('the room’s lift', () => {
  const fill = { presentationType: 'fill', presentationConfig: {} } as const
  const plain = (colour: string) => sharp({ create: { width: 400, height: 400, channels: 3, background: colour } }).png().toBuffer()
  const centre = async (jpeg: Buffer) => (await pixels(jpeg)).at(320, 180)[0]!

  it('follows the lifts chosen on the panel: more the dimmer, none from 500 lux or when not said', () => {
    expect(liftForLux(5)).toBeCloseTo(1.96, 2)
    expect(liftForLux(28)).toBeCloseTo(1.05, 2)
    expect(liftForLux(77)).toBeCloseTo(0.727, 2)
    expect(liftForLux(200)).toBeCloseTo(0.252, 2) // fading out above the brightest measured
    expect(liftForLux(0)).toBe(2.5) // never more than the strongest tried
    expect(liftForLux(500)).toBe(0)
    expect(liftForLux(null)).toBe(0)
  })

  it('opens a dark picture on the panel, and leaves a light one and the view as they are', async () => {
    // A small screen: the panel's tasks run on every pixel.
    const render = (source: Buffer, options: { target?: 'panel'; roomLux?: number }) => renderPicture(source, fill, 640, 360, options)
    const dark = await plain('#303030')
    const light = await plain('#d0d0d0')
    const roomLux = 28
    expect(await centre(await render(dark, { target: 'panel', roomLux }))).toBeGreaterThan((await centre(await render(dark, { target: 'panel' }))) + 25)
    expect(Math.abs((await centre(await render(light, { target: 'panel', roomLux }))) - (await centre(await render(light, { target: 'panel' }))))).toBeLessThanOrEqual(2)
    expect(await render(dark, { roomLux })).toEqual(await render(dark, {}))
  })
})

describe('presentations', () => {
  it('are the same when they show a picture the same', () => {
    const mat = (colour: 'white' | 'cream', margin: number) => ({ presentationType: 'mat', presentationConfig: { colour, margin } }) as const
    const fill = { presentationType: 'fill', presentationConfig: {} } as const
    expect(samePresentation(mat('cream', 12), mat('cream', 12))).toBe(true)
    expect(samePresentation(mat('cream', 12), mat('cream', 13))).toBe(false)
    expect(samePresentation(mat('cream', 12), mat('white', 12))).toBe(false)
    expect(samePresentation(fill, fill)).toBe(true)
    expect(samePresentation(fill, mat('white', 20))).toBe(false)
  })

  it('fill in a presentation from what is given', () => {
    const mat = (colour: string, margin: number) => ({ presentationType: 'mat', presentationConfig: { colour, margin } })
    expect(presentationOf(null)).toEqual(mat('white', 20))
    expect(presentationOf({ presentationType: 'mat', presentationConfig: { margin: 5 } })).toEqual(mat('white', 5))
    expect(presentationOf({ presentationType: 'mat', presentationConfig: { colour: 'pink', margin: 500, other: 1 } })).toEqual(mat('white', 20))
    expect(presentationOf({ presentationType: 'fill', presentationConfig: { colour: 'black' } })).toEqual({ presentationType: 'fill', presentationConfig: {} })
    expect(presentationOf({ presentationType: 'tiled' })).toEqual(mat('white', 20))
  })
})
