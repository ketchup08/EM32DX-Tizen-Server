import sharp from 'sharp'
import { z } from 'zod'
import { COLOUR_LABELS, MARGIN_MM, MAT_COLOURS, type MatColour } from '../mat-board.js'
import { linearOf, type Rgb, toward, u8ToLinear } from '../colour.js'
import { perceivedLinear } from '../inks.js'
import { option } from '../options.js'
import { task, type Window } from '../pipeline.js'
import { decode, scaled } from '../resample.js'

/** The EM32DX's pixel pitch: the passe-partout is set in millimetres. */
export const PIXEL_PITCH_MM = 0.272

const WHITE: Rgb = [1, 1, 1]
const BLACK: Rgb = [0, 0, 0]
/**
 * The boards in a view, linear. Grey is Frame's 42 % of the way from black to
 * white; cream is white with 30 % of the panel's yellow ink, as it looks
 * beside the panel's white (mat.py _cream with Frame's measured EM32DX inks).
 */
export const BOARDS: Record<Exclude<MatColour, 'self'>, Rgb> = {
  white: WHITE,
  cream: linearOf([255, 248, 218]),
  grey: [0.42, 0.42, 0.42],
  black: BLACK,
}
/** The black board's core, lit and shaded (how far toward white): its own black would hide the cut. */
const BLACK_CORE = { lit: 0.34, shaded: 0.22 }
/** The boards' plain colours, which Frame composes the picture on before it sharpens (pipeline.py _NOMINAL_MATS). */
const BEHIND: Record<Exclude<MatColour, 'self'>, Rgb> = {
  white: linearOf([255, 255, 255]),
  cream: linearOf([255, 248, 218]),
  grey: linearOf([150, 150, 150]),
  black: linearOf([0, 0, 0]),
}
/** The cream board on the panel: white with this share of yellow ink and no other (0.2-0.25 drew streaks of yellow). */
const CREAM_YELLOW = 0.3
/** The self board: the picture itself, covering the screen as fill does, blurred this hard, as a share of the screen's short side. */
const SELF_BLUR = 1 / 30
/** The self board's bevel, the picture's own light multiplied: shade, then light. */
const SELF_BEVEL = { shaded: 0.85, lit: 1.15 }

/** White, black and the board, as the target shows them: the panel's inks, or ideal ones. */
function palette(target: 'panel' | 'view', colour: Exclude<MatColour, 'self'>): { white: Rgb; black: Rgb; board: Rgb } {
  if (target === 'view') return { white: WHITE, black: BLACK, board: BOARDS[colour] }
  // Frame's mat_color: the boards made of the panel's perceived inks.
  const white = perceivedLinear('white')
  const black = perceivedLinear('black')
  const yellow = perceivedLinear('yellow')
  const f = Math.fround
  const board: Record<Exclude<MatColour, 'self'>, Rgb> = {
    white,
    black,
    // In 32-bit floats, step by step, as Frame's numpy: the mat's dither follows to the bit.
    grey: black.map((b, i) => f(b + f(f(white[i]! - b) * f(0.42)))) as Rgb,
    cream: white.map((w, i) => f(f(w * f(1 - CREAM_YELLOW)) + f(yellow[i]! * f(CREAM_YELLOW)))) as Rgb,
  }
  return { white, black, board: board[colour] }
}

/** Where the window goes: as large as the margin allows, the picture's shape, centred. */
export function matWindow(picture: { width: number; height: number }, screen: { width: number; height: number }, marginMm: number): Window {
  const pad = Math.min(Math.round(marginMm / PIXEL_PITCH_MM), Math.floor((Math.min(screen.width, screen.height) - 2) / 2))
  const availW = screen.width - 2 * pad
  const availH = screen.height - 2 * pad
  const aspect = picture.width / picture.height
  const [w, h] = availW / availH > aspect ? [Math.max(1, Math.round(availH * aspect)), availH] : [availW, Math.max(1, Math.round(availW / aspect))]
  return { x: Math.floor((screen.width - w) / 2), y: pad + Math.floor((availH - h) / 2), w, h }
}

/** Every bevel pixel round the window and its side (0 left, 1 top, 2 right, 3 bottom; mitred corners), on open edges only. */
export function eachBevel(width: number, height: number, win: Window, bevel: number, visit: (p: number, side: number) => void): void {
  const open = [win.x > 0, win.y > 0, win.x + win.w < width, win.y + win.h < height]
  for (let y = Math.max(win.y - bevel, 0); y < Math.min(win.y + win.h + bevel, height); y++) {
    for (let x = Math.max(win.x - bevel, 0); x < Math.min(win.x + win.w + bevel, width); x++) {
      const out = [win.x - x, win.y - y, x - (win.x + win.w - 1), y - (win.y + win.h - 1)]
      let side = 0
      for (let i = 1; i < 4; i++) if (out[i]! > out[side]!) side = i
      const dist = out[side]!
      if (dist > 0 && dist <= bevel && open[side]) visit(y * width + x, side)
    }
  }
}

/**
 * Layout `mat` (Frame's imaging/mat.py): all of the picture, in a window cut
  * into a passe-partout of `colour` (`self`: the picture itself, blurred, its
  * own board — the default), at least `margin` mm wide; the window's
 * bevel shaded on the left and top, lit on the right and bottom (the light
 * comes from the upper left). The board in the target's colours.
 */
export const mat = task({
  name: 'mat',
  targets: ['panel', 'view'],
  options: {
    colour: option({ label: 'Colour', description: "The passe-partout's colour, or the picture itself blurred as its own board", schema: z.enum(MAT_COLOURS), default: 'self', levels: ['entry'], ui: 'main', labels: COLOUR_LABELS }),
    margin: option({
      label: 'Width',
      unit: 'mm',
      description: "The passe-partout's width at its narrowest (the window keeps the picture's shape)",
      schema: z.number().min(MARGIN_MM.min).max(MARGIN_MM.max),
      default: MARGIN_MM.default,
      levels: ['entry'],
      ui: 'main',
    }),
    bevel: option({
      label: 'Bevel',
      description: "The window's bevel, as a share of the screen's short side (at least 3 pixels)",
      schema: z.number().min(0).max(0.05),
      default: 0.006,
      levels: ['panel', 'entry'],
      ui: 'api',
    }),
  },
  apply: async (render, values) => {
    const { colour, margin } = values
    const { width, height } = render
    const picture = await decode(render.source)
    const win = matWindow(picture, render, margin)
    render.picture = scaled(picture, win.w, win.h)
    render.window = win
    const bevel = Math.max(3, Math.round(Math.min(width, height) * values.bevel))

    let data: Float32Array
    let board: Rgb
    let behind: Rgb
    if (colour === 'self') {
      // The picture itself as the board: covering the screen as fill does, blurred with sharp.
      const sigma = Math.max(6, Math.round(Math.min(width, height) * SELF_BLUR))
      const { data: raw } = await sharp(picture.data, { raw: { width: picture.width, height: picture.height, channels: 3 } })
        .resize({ width, height, fit: sharp.fit.cover })
        .blur(sigma)
        .raw()
        .toBuffer({ resolveWithObject: true })
      data = u8ToLinear(raw as Uint8Array<ArrayBuffer>)
      // The board's mean colour, for the crease's dots and the sharpening behind the picture.
      board = [0, 0, 0]
      for (let i = 0; i < data.length; i += 3) {
        board[0]! += data[i]!
        board[1]! += data[i + 1]!
        board[2]! += data[i + 2]!
      }
      const n = data.length / 3
      board = [board[0]! / n, board[1]! / n, board[2]! / n]
      behind = board
      // The bevel shades and lights the picture's own light, as the flat boards shade theirs.
      eachBevel(width, height, win, bevel, (p, side) => {
        const f = side < 2 ? SELF_BEVEL.shaded : SELF_BEVEL.lit
        for (let c = 0; c < 3; c++) data[p * 3 + c] = Math.min(1, data[p * 3 + c]! * f)
      })
    } else {
      const { white, black, board: b } = palette(render.target, colour)
      data = new Float32Array(width * height * 3)
      for (let p = 0; p < width * height; p++) data.set(b, p * 3)
      const [lit, shaded] =
        colour === 'black' ? [toward(b, white, BLACK_CORE.lit), toward(b, white, BLACK_CORE.shaded)] : [toward(b, white, 0.2), toward(b, black, 0.15)]
      eachBevel(width, height, win, bevel, (p, side) => data.set(side < 2 ? shaded : lit, p * 3))
      board = b
      behind = BEHIND[colour]
    }
    render.surround = { width, height, data }
    render.mat = { colour, board, bevel, behind }
  },
})