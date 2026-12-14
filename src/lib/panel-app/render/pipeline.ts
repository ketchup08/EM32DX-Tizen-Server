import type { MatColour } from '../presentation.js'
import type { Rgb } from './colour.js'

/*
 * A picture is rendered by a pipeline: tasks run in order on one Render,
 * each doing one thing to it (Frame's imaging/pipeline.py). The first lays
 * the picture out (fill or mat), the last encodes the file.
 */

/** Who the file is for: the panel (graded for its inks), or a view of it in the web UI. */
export type Target = 'panel' | 'view'

export interface Window {
  x: number
  y: number
  w: number
  h: number
}

/** Pixels in linear-light sRGB, 3 floats a pixel. */
export interface Image {
  width: number
  height: number
  data: Float32Array
}

/** The passe-partout round the picture, as the mat task laid it. */
export interface Mat {
  colour: MatColour
  /** The board's colour as the target shows it, linear. */
  board: Rgb
  /** The window's bevel, in pixels. */
  bevel: number
  /** What the sharpening sees round the picture: the board's plain colour, linear (Frame's _NOMINAL_MATS). */
  behind: Rgb
}

export interface Render {
  readonly source: Uint8Array
  readonly target: Target
  /** The screen's size. */
  readonly width: number
  readonly height: number
  /** The picture at its size on the screen (set by the layout task). */
  picture: Image
  /** Where the picture goes on the screen. */
  window: Window
  /** The whole screen round the window (the mat); null when the picture covers it all. */
  surround: Image | null
  mat: Mat | null
  /** The room's shadow lift (set by the lift task, applied by grade): its amount, and each picture pixel's share of it. */
  lift: { amount: number; weight: Float32Array } | null
  /** The finished file (set by the last task). */
  jpeg: Buffer | null
}

export type Task = (render: Render) => void | Promise<void>

export function newRender(source: Uint8Array, target: Target, width: number, height: number): Render {
  return {
    source,
    target,
    width,
    height,
    picture: { width: 0, height: 0, data: new Float32Array(0) },
    window: { x: 0, y: 0, w: 0, h: 0 },
    surround: null,
    mat: null,
    lift: null,
    jpeg: null,
  }
}

export async function runPipeline(tasks: readonly Task[], render: Render): Promise<Render> {
  for (const task of tasks) await task(render)
  return render
}

/** Each pixel of the screen outside the window (the mat's own pixels). */
export function eachOutside(render: Render, visit: (p: number) => void): void {
  const { width, height, window: win } = render
  for (let y = 0; y < height; y++) {
    const inside = y >= win.y && y < win.y + win.h
    for (let x = 0; x < width; x++) if (!inside || x < win.x || x >= win.x + win.w) visit(y * width + x)
  }
}
