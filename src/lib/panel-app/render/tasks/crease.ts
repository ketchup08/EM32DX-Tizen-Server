import { oklab, type Rgb } from '../colour.js'
import { deviceLinear, type Ink, perceivedLinear } from '../inks.js'
import { task } from '../pipeline.js'

/** One character a pixel along the line: an ink, or none (Frame E14). */
const ON_LIGHT = 'k.'
const ON_DARK = 'w.b.' // white alone stands out too much on a dark board
const INKS: Record<string, Ink['name']> = { k: 'black', w: 'white', b: 'blue' }

/** A board darker than halfway between the panel's black and white (OKLab lightness). */
export function darkBoard(board: Rgb): boolean {
  const [white, black, own] = [perceivedLinear('white'), perceivedLinear('black'), board].map((c) => oklab(...c)[0])
  return (own! - black!) / Math.max(white! - black!, 1e-6) < 0.5
}

/**
 * The dotted crease where the bevel meets the board's face, all round the
 * window, in pure inks (Frame E14): on a light board the lit bevels are as
 * light as the face, and the crease shows where the cut is. After the board
 * is in inks. Nothing without a mat.
 */
export const crease = task({
  name: 'crease',
  targets: ['panel'],
  options: {},
  apply: (render) => {
    const { mat, surround, width, height, window: win } = render
    if (!mat || !surround) return
    const pattern = darkBoard(mat.board) ? ON_DARK : ON_LIGHT
    const inside = (x: number, y: number) => x >= win.x && x < win.x + win.w && y >= win.y && y < win.y + win.h
    const dot = (x: number, y: number) => {
      const name = INKS[pattern[(x + y) % pattern.length]!]
      if (name && !inside(x, y)) surround.data.set(deviceLinear(name), (y * width + x) * 3)
    }
    const { bevel } = mat
    const [x0, y0, x1, y1] = [Math.max(win.x - bevel, 0), Math.max(win.y - bevel, 0), Math.min(win.x + win.w + bevel, width), Math.min(win.y + win.h + bevel, height)]
    for (const y of [win.y - bevel, win.y + win.h - 1 + bevel]) if (y >= 0 && y < height) for (let x = x0; x < x1; x++) dot(x, y)
    for (const x of [win.x - bevel, win.x + win.w - 1 + bevel]) if (x >= 0 && x < width) for (let y = y0; y < y1; y++) dot(x, y)
  },
})
