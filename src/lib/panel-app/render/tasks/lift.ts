import { clamp01, oklab, type Rgb, smoothstep } from '../colour.js'
import { z } from 'zod'
import { liftForLux } from '../../room-light.js'
import { option } from '../options.js'
import { type Render, task } from '../pipeline.js'
import { gaussianBlur } from './sharpen.js'

export { LIFT_MOST, liftForLux } from '../../room-light.js'

/*
 * Room light (Frame's E22, branch claude/low-light-lift): a reflective panel
 * in a dim room shows its dark tones as one black, so they are lifted before
 * the grade, the more the dimmer the room. A lift k is the tone curve with
 * shadows 0.6 k (at most 1) and gamma 1 + 0.3 k, on OKLab lightness only:
 * black and white stay, and so does the colour. The picture only: the mat is
 * left as it is. The lift for a room's lux: room-light.ts.
 */

/**
 * Where a picture takes the lift: by how light the picture is about each
 * pixel, its OKLab lightness blurred over AROUND of the screen's longer side.
 * All of it where that is darker than AROUND_DARK, none where it is lighter
 * than AROUND_LIGHT: a dark corner of a light picture opens, a light one
 * stays, and a small dark spot in a light picture (an eye) takes little.
 * Worked out on the screen brought to about AROUND_SIZE pixels a side.
 */
const AROUND = 0.02
const AROUND_DARK = 0.35
const AROUND_LIGHT = 0.7
const AROUND_SIZE = 640

/**
 * Works out the room's lift for the picture (its amount from the light at
 * the panel, liftForLux): how much of it each pixel takes, by the picture
 * about it. Before the sharpening; `grade` applies it. Nothing for no lift.
 */
export const lift = task({
  name: 'lift',
  targets: ['panel'],
  options: {
    roomLux: option({
      label: 'Light at the panel',
      unit: 'lux',
      description: 'Dark tones are lifted for a dim room (Frame E22); empty: no lift',
      schema: z.number().min(0).max(100_000).nullable(),
      default: null,
      levels: ['panel', 'entry'],
      ui: 'main',
    }),
  },
  apply: (render, { roomLux }) => {
    const amount = liftForLux(roomLux)
    if (amount > 0) render.lift = { amount, weight: liftWeight(render) }
  },
})

/** How much of the lift each picture pixel takes, 0 to 1 (Frame's lift_weight). */
export function liftWeight(render: Render): Float32Array {
  const { width, height, picture, window: win } = render
  const step = Math.max(1, Math.ceil(Math.max(width, height) / AROUND_SIZE))
  const sw = Math.ceil(width / step)
  const sh = Math.ceil(height / step)
  // The screen brought down, the picture's lightness where it is (`seen`), the mat left out.
  const light = new Float32Array(sw * sh)
  const seen = new Float32Array(sw * sh)
  const lab: Rgb = [0, 0, 0]
  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const x = sx * step - win.x
      const y = sy * step - win.y
      if (x < 0 || y < 0 || x >= picture.width || y >= picture.height) continue
      const at = (y * picture.width + x) * 3
      oklab(picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!, lab)
      light[sy * sw + sx] = clamp01(lab[0])
      seen[sy * sw + sx] = 1
    }
  }
  const sigma = Math.max(1, (AROUND * Math.max(width, height)) / step)
  const amount = gaussianBlur(seen, sw, sh, sigma)
  const sum = gaussianBlur(
    light.map((l, i) => l * seen[i]!),
    sw,
    sh,
    sigma,
  )
  const small = new Float32Array(sw * sh)
  for (let i = 0; i < small.length; i++) {
    const around = amount[i]! > 1e-3 ? sum[i]! / Math.max(amount[i]!, 1e-6) : 1 // no picture near: none
    small[i] = 1 - smoothstep(AROUND_DARK, AROUND_LIGHT, around)
  }
  // Back to full size (bilinear, pixel centres), for the picture's pixels only.
  const weight = new Float32Array(picture.width * picture.height)
  for (let y = 0; y < picture.height; y++) {
    const fy = Math.min(Math.max(((win.y + y + 0.5) * sh) / height - 0.5, 0), sh - 1)
    const y0 = Math.floor(fy)
    const y1 = Math.min(y0 + 1, sh - 1)
    const ty = fy - y0
    for (let x = 0; x < picture.width; x++) {
      const fx = Math.min(Math.max(((win.x + x + 0.5) * sw) / width - 0.5, 0), sw - 1)
      const x0 = Math.floor(fx)
      const x1 = Math.min(x0 + 1, sw - 1)
      const tx = fx - x0
      const top = small[y0 * sw + x0]! * (1 - tx) + small[y0 * sw + x1]! * tx
      const bottom = small[y1 * sw + x0]! * (1 - tx) + small[y1 * sw + x1]! * tx
      weight[y * picture.width + x] = top * (1 - ty) + bottom * ty
    }
  }
  return weight
}
