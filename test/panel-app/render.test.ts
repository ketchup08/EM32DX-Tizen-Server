import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { matWindow, PIXEL_PITCH_MM, renderPicture } from '../../src/lib/panel-app/render.js'
import { parsePresentationKey, presentationKey, presentationOf } from '../../src/lib/panel-app/presentation.js'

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

describe('presentation keys', () => {
  it('name a presentation and read back', () => {
    expect(presentationKey({ presentationType: 'fill', presentationConfig: {} })).toBe('fill')
    expect(presentationKey({ presentationType: 'mat', presentationConfig: { colour: 'cream', margin: 12.34 } })).toBe('mat-cream-12.3')
    expect(parsePresentationKey('mat-cream-12.3')).toEqual({ presentationType: 'mat', presentationConfig: { colour: 'cream', margin: 12.3 } })
    expect(parsePresentationKey('mat-pink-12')).toBeNull()
    expect(parsePresentationKey('mat-white-500')).toBeNull()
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
