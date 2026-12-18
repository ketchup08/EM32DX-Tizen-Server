import type { MatColour } from './mat-board.js'
import type { Rgb } from './colour.js'
import type { Options, Target, ValuesOf } from './options.js'

/*
 * A picture is rendered by a pipeline: tasks run in order on one Render,
 * each doing one thing to it (Frame's imaging/pipeline.py), each with the
 * options it declares (options.ts). The first lays the picture out (fill or
 * mat), the last encodes the file.
 */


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

/**
 * One step of the pipeline: the options it reads (its values come as
 * `values`, under its name: `sharpen.amount`), the targets it runs for, and
 * what it does. A choice between tasks (choose.ts) has `variants`, each
 * variant's values under its name (`layout.mat.colour`).
 */
export interface Task<O extends Options = Options, V = ValuesOf<O>> {
  name: string
  targets: readonly Target[]
  options: O
  variants?: Readonly<Record<string, AnyTask>>
  /** A choice's `type` value that is no variant (the layout's `auto`): which variant the picture gets. */
  auto?: Auto
  apply(render: Render, values: V): void | Promise<void>
}

/** A choice's `type` value that is no variant (choose.ts's `auto`), and the variant the picture gets. */
export interface Auto {
  /** The value of `type` that stands for auto (not a variant's name). */
  value: string
  /** Which variant the picture gets, from its own pixels and the screen. */
  pick(source: Uint8Array, screen: { width: number; height: number }, values: any): string | Promise<string>
}

/** Any task, whatever its values (a pipeline mixes them). */
export type AnyTask = Task<Options, any>

/** A task, its name kept as a literal type (for the pipeline's values) and its values typed by its options. */
export const task = <const N extends string, O extends Options>(t: Task<O> & { name: N }): Task<O> & { name: N } => t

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

/** Each pixel of the screen outside the window (the mat's own pixels). */
export function eachOutside(render: Render, visit: (p: number) => void): void {
  const { width, height, window: win } = render
  for (let y = 0; y < height; y++) {
    const inside = y >= win.y && y < win.y + win.h
    for (let x = 0; x < width; x++) if (!inside || x < win.x || x >= win.x + win.w) visit(y * width + x)
  }
}
