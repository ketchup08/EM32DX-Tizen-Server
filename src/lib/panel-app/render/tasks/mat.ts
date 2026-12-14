import sharp from 'sharp'
import type { MatColour, MatConfig } from '../../presentation.js'
import { linearOf, type Rgb, toward } from '../colour.js'
import { perceivedLinear } from '../inks.js'
import type { Task, Window } from '../pipeline.js'
import { scaled } from './fill.js'

/** The EM32DX's pixel pitch: the passe-partout is set in millimetres. */
export const PIXEL_PITCH_MM = 0.272
/** The window's bevel, as a share of the screen's short side. */
export const BEVEL = 0.006

const WHITE: Rgb = [1, 1, 1]
const BLACK: Rgb = [0, 0, 0]
/**
 * The boards in a view, linear. Grey is Frame's 42 % of the way from black to
 * white; cream is white with 30 % of the panel's yellow ink, as it looks
 * beside the panel's white (mat.py _cream with Frame's measured EM32DX inks).
 */
export const BOARDS: Record<MatColour, Rgb> = {
  white: WHITE,
  cream: linearOf([255, 248, 218]),
  grey: [0.42, 0.42, 0.42],
  black: BLACK,
}
/** The black board's core, lit and shaded (how far toward white): its own black would hide the cut. */
const BLACK_CORE = { lit: 0.34, shaded: 0.22 }
/** The cream board on the panel: white with this share of yellow ink and no other (0.2-0.25 drew streaks of yellow). */
const CREAM_YELLOW = 0.3

/** White, black and the board, as the target shows them: the panel's inks, or ideal ones. */
function palette(target: 'panel' | 'view', colour: MatColour): { white: Rgb; black: Rgb; board: Rgb } {
  if (target === 'view') return { white: WHITE, black: BLACK, board: BOARDS[colour] }
  // Frame's mat_color: the boards made of the panel's perceived inks.
  const white = perceivedLinear('white')
  const black = perceivedLinear('black')
  const yellow = perceivedLinear('yellow')
  const board: Record<MatColour, Rgb> = {
    white,
    black,
    grey: black.map((b, i) => b + (white[i]! - b) * 0.42) as Rgb,
    cream: white.map((w, i) => w * (1 - CREAM_YELLOW) + yellow[i]! * CREAM_YELLOW) as Rgb,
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
 * into a passe-partout of `colour`, at least `margin` mm wide; the window's
 * bevel shaded on the left and top, lit on the right and bottom (the light
 * comes from the upper left). The board in the target's colours.
 */
export const mat =
  ({ colour, margin }: MatConfig): Task =>
  async (render) => {
    const { width, height } = render
    const meta = await sharp(render.source).metadata()
    const upright = meta.autoOrient ?? { width: meta.width, height: meta.height }
    const win = matWindow(upright, render, margin)
    render.picture = await scaled(render.source, win.w, win.h, 'fill')
    render.window = win

    const { white, black, board } = palette(render.target, colour)
    const data = new Float32Array(width * height * 3)
    for (let p = 0; p < width * height; p++) data.set(board, p * 3)
    const [lit, shaded] =
      colour === 'black' ? [toward(board, white, BLACK_CORE.lit), toward(board, white, BLACK_CORE.shaded)] : [toward(board, white, 0.2), toward(board, black, 0.15)]
    const bevel = Math.max(3, Math.round(Math.min(width, height) * BEVEL))
    eachBevel(width, height, win, bevel, (p, side) => data.set(side < 2 ? shaded : lit, p * 3))
    render.surround = { width, height, data }
    render.mat = { colour, board, bevel }
  }
