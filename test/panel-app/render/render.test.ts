import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { liftForLux, matWindow, PIXEL_PITCH_MM } from '../../../src/lib/panel-app/render/index.js'
import { FILL, matIn } from '../../helpers/panel-app.js'
import { renderWith as renderPicture } from '../../helpers/render.js'

const LANDSCAPE = { width: 2560, height: 1440 }

/** A red picture of this size. */
const red = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#c00000' } }).png().toBuffer()
/** A picture red above, blue below: a self board shows the cut blurred. */
const redBlue = () => {
  const data = Buffer.alloc(400 * 400 * 3)
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 400; x++) {
      const p = (y * 400 + x) * 3
      data[p] = y < 200 ? 192 : 0
      data[p + 2] = y < 200 ? 0 : 192
    }
  }
  return sharp(data, { raw: { width: 400, height: 400, channels: 3 } }).png().toBuffer()
}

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
    const jpeg = await renderPicture(await red(300, 300), matIn('white'), 2560, 1440)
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
    const jpeg = await renderPicture(await red(300, 300), matIn('black'), 1440, 2560)
    const { info, at } = await pixels(jpeg)
    expect(info).toMatchObject({ width: 1440, height: 2560 })
    expect(at(10, 10).every((v) => v < 8)).toBe(true)
    const win = matWindow({ width: 300, height: 300 }, { width: 1440, height: 2560 }, 20)
    expect(at(win.x + win.w + 3, 1280)[0]!).toBeGreaterThan(30) // the lit grey core
  })

  it('can be the picture itself, blurred as its own board', async () => {
    const { at } = await pixels(await renderPicture(await redBlue(), matIn('self'), 2560, 1440))
    const win = matWindow({ width: 400, height: 400 }, LANDSCAPE, 20)
    // The picture stays sharp in its window.
    expect(at(1280, win.y + 100)[0]!).toBeGreaterThan(150) // red above
    expect(at(1280, win.y + win.h - 100)[2]!).toBeGreaterThan(150) // blue below
    // The board is the picture covering the screen, blurred: red above, blue below.
    expect(at(200, 300)[0]!).toBeGreaterThan(140)
    expect(at(200, 1200)[2]!).toBeGreaterThan(140)
    // And blurred: where the halves meet, the board blends them (the cut is at screen y 720).
    const blend = at(200, 720)
    expect(blend[0]!).toBeGreaterThan(30)
    expect(blend[2]!).toBeGreaterThan(30)
  })

  it('defaults to the picture itself', async () => {
    const { at } = await pixels(await renderPicture(await redBlue(), {}, 2560, 1440))
    // No colour given: the blurred picture is the board, not a flat white one.
    expect(at(200, 300)[0]!).toBeGreaterThan(140) // red above the cut
    expect(at(200, 1200)[2]!).toBeGreaterThan(140) // blue below
    const blend = at(200, 720)
    expect(blend[0]!).toBeGreaterThan(30)
    expect(blend[2]!).toBeGreaterThan(30)
  })
})

describe('filling the screen', () => {
  it('covers it all and cuts off the overflow', async () => {
    const jpeg = await renderPicture(await red(400, 400), FILL, 2560, 1440)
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

  it('cuts where the strategy says: the middle, or the part with the most detail', async () => {
    // A tall picture: grey on top, a checkerboard (the most detail) below.
    const data = Buffer.alloc(400 * 800 * 3)
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 400; x++) {
        const p = (y * 400 + x) * 3
        if (y < 600) {
          data[p] = data[p + 1] = data[p + 2] = 128
        } else {
          const on = ((x >> 4) + (y >> 4)) % 2 === 0
          data[p] = on ? 192 : 0 // red or black squares
          data[p + 1] = data[p + 2] = 0
        }
      }
    }
    const picture = await sharp(data, { raw: { width: 400, height: 800, channels: 3 } }).png().toBuffer()
    const crop = (strategy: 'centre' | 'entropy') => renderPicture(picture, { layout: { type: 'fill', fill: { strategy } } }, 640, 360)
    const middle = await pixels(await crop('centre'))
    const detailed = await pixels(await crop('entropy'))
    // The middle crop shows the grey; the entropy crop went to the checkerboard.
    expect(middle.at(320, 180).every((v, i) => Math.abs(v - [128, 128, 128][i]!) <= 3)).toBe(true)
    expect(detailed.at(320, 180).every((v, i) => Math.abs(v - [128, 128, 128][i]!) <= 3)).toBe(false)
    const bottom = detailed.at(320, 350)
    expect(bottom[0]! < 30 || (bottom[0]! > 160 && bottom[1]! < 30)).toBe(true) // a black or red square
  })

  it('cuts the area chosen by hand, of the picture as it is seen (EXIF turned)', async () => {
    // Four quadrants: red, green / blue, white; stored on its side, EXIF turning it upright.
    const data = Buffer.alloc(400 * 400 * 3)
    const colours = [[192, 0, 0], [0, 192, 0], [0, 0, 192], [255, 255, 255]]
    for (let y = 0; y < 400; y++)
      for (let x = 0; x < 400; x++) data.set(colours[(y < 200 ? 0 : 2) + (x < 200 ? 0 : 1)]!, (y * 400 + x) * 3)
    const upright = await sharp(data, { raw: { width: 400, height: 400, channels: 3 } }).png().toBuffer()
    // Turned a quarter left on disk; orientation 6 turns it back.
    const sideways = await sharp(upright).rotate(-90).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer()
    const byHand = (area: { x: number; y: number; w: number; h: number }) =>
      renderPicture(sideways, { layout: { type: 'fill', fill: { strategy: 'manual', area } } }, 640, 360)
    const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]!) <= 30)
    // The bottom right quadrant: white; the top left: red.
    expect(near((await pixels(await byHand({ x: 0.55, y: 0.6, w: 0.4, h: 0.225 }))).at(320, 180), [255, 255, 255])).toBe(true)
    expect(near((await pixels(await byHand({ x: 0.05, y: 0.1, w: 0.4, h: 0.225 }))).at(320, 180), [192, 0, 0])).toBe(true)
    // By hand without an area: the middle.
    const middle = await renderPicture(sideways, { layout: { type: 'fill', fill: { strategy: 'manual' } } }, 640, 360)
    expect((await pixels(middle)).info).toMatchObject({ width: 640, height: 360 })
  })
})

describe('the panel’s copy', () => {
  const plain = (colour: string, width = 300, height = 300) => sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer()
  const mat = (colour: 'white' | 'cream' | 'grey' | 'black') => matIn(colour)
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
    const fill = FILL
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

  it('leaves the self board to the panel to dither, as the picture, graded as the picture', async () => {
    const { at } = await pixels(await renderPicture(await redBlue(), matIn('self'), 2560, 1440, panel))
    // Where the halves blend, the board is smooth, not dots of pure ink: neighbours alike, and far from any ink.
    const blend = at(200, 720)
    expect(dist(nearestInk(blend), blend)).toBeGreaterThan(60)
    for (const [dx, dy] of [[1, 0], [0, 1], [3, 2]]) expect(dist(at(200 + dx, 720 + dy), blend)).toBeLessThan(25)
    // Graded as the picture, not pushed further: its red no stronger than the picture's own.
    const win = matWindow({ width: 400, height: 400 }, LANDSCAPE, 20)
    expect(at(200, 300)[0]!).toBeLessThanOrEqual(at(1280, win.y + 100)[0]! + 8)
  })
})

describe('the room’s lift', () => {
  const fill = FILL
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