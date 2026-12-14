import { linearOf, oklab, type Rgb } from '../colour.js'
import { EM32DX } from '../inks.js'
import type { Render, Task } from '../pipeline.js'

/** Floyd-Steinberg, for left-to-right scanning: [dy, dx, weight]. */
const FLOYD_STEINBERG: [number, number, number][] = [
  [0, 1, 7 / 16],
  [1, -1, 3 / 16],
  [1, 0, 5 / 16],
  [1, 1, 1 / 16],
]
/** How far an accumulated pixel may stray outside [0, 1] before it is matched: less smearing from out-of-gamut colours. */
const ERROR_CLAMP = 0.25

/**
 * The mat in the panel's pure inks (Frame's pipeline._finish): its board
 * and bevels dithered here, in the colours the inks really have, which the
 * panel then keeps 1:1, while it dithers the picture itself. Nothing without
 * a mat.
 */
export const ink = (): Task => (render) => {
  const { surround } = render
  if (!render.mat || !surround) return
  const inks = ditherToInks(surround.data, render.width, render.height, outsideWindow(render))
  const device = EM32DX.map((i) => linearOf(i.device))
  for (let p = 0; p < inks.length; p++) if (inks[p] !== NONE) surround.data.set(device[inks[p]!]!, p * 3)
}

const NONE = 255

function outsideWindow({ width, height, window: win }: Render): Uint8Array {
  const mask = new Uint8Array(width * height).fill(1)
  for (let y = win.y; y < win.y + win.h; y++) mask.fill(0, y * width + win.x, y * width + win.x + win.w)
  return mask
}

/**
 * Frame's error_diffusion (Floyd-Steinberg, serpentine, nearest ink in
 * OKLab, error in linear light) of the pixels `only` marks, as if the rest
 * were not there: each one's index in EM32DX (others NONE).
 */
export function ditherToInks(img: Float32Array, width: number, height: number, only: Uint8Array): Uint8Array {
  const inks = EM32DX.map((i) => linearOf(i.perceived))
  const match = inks.map((c) => oklab(...c))
  const buf = Float32Array.from(img)
  const out = new Uint8Array(width * height).fill(NONE)
  const lab: Rgb = [0, 0, 0]
  const lo = -ERROR_CLAMP
  const hi = 1 + ERROR_CLAMP
  for (let y = 0; y < height; y++) {
    const reverse = y % 2 === 1
    for (let i = 0; i < width; i++) {
      const x = reverse ? width - 1 - i : i
      const p = y * width + x
      if (!only[p]) continue
      const r = Math.min(Math.max(buf[p * 3]!, lo), hi)
      const g = Math.min(Math.max(buf[p * 3 + 1]!, lo), hi)
      const b = Math.min(Math.max(buf[p * 3 + 2]!, lo), hi)
      oklab(r, g, b, lab)
      let best = 0
      let bestD = Infinity
      for (let k = 0; k < match.length; k++) {
        const m = match[k]!
        const d = (lab[0] - m[0]) ** 2 + (lab[1] - m[1]) ** 2 + (lab[2] - m[2]) ** 2
        if (d < bestD) {
          bestD = d
          best = k
        }
      }
      out[p] = best
      const chosen = inks[best]!
      const er = r - chosen[0]
      const eg = g - chosen[1]
      const eb = b - chosen[2]
      for (const [dy, dx, w] of FLOYD_STEINBERG) {
        const yy = y + dy
        const xx = reverse ? x - dx : x + dx
        if (yy >= height || xx < 0 || xx >= width) continue
        const q = yy * width + xx
        if (!only[q]) continue
        buf[q * 3] = buf[q * 3]! + er * w
        buf[q * 3 + 1] = buf[q * 3 + 1]! + eg * w
        buf[q * 3 + 2] = buf[q * 3 + 2]! + eb * w
      }
    }
  }
  return out
}
