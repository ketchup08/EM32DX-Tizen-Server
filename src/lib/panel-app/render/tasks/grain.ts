import { z } from 'zod'
import { option } from '../options.js'
import { eachOutside, task } from '../pipeline.js'

/**
 * Paper grain on a cream or grey board (Frame's mat._texture), so it reads
 * as card rather than a flat colour. The same every time.
 */
export const grain = task({
  name: 'grain',
  targets: ['panel'],
  options: {
    strength: option({ label: 'Paper grain', description: 'Relative brightness swing: barely there', schema: z.number().min(0).max(0.05), default: 0.003, levels: ['panel', 'entry'], ui: 'api' }),
  },
  apply: (render, { strength }) => {
    const { mat, surround } = render
    if (!mat || !surround || (mat.colour !== 'cream' && mat.colour !== 'grey')) return
    const noise = paperGrain(render.width, render.height)
    eachOutside(render, (p) => {
      const f = 1 + strength * noise[p]!
      for (let c = 0; c < 3; c++) surround.data[p * 3 + c] = Math.min(1, Math.max(0, surround.data[p * 3 + c]! * f))
    })
  },
})

/** Faint, smooth noise: normal noise on a coarse grid, interpolated; seeded. */
export function paperGrain(width: number, height: number, cell = 8, seed = 7): Float32Array {
  const cw = Math.floor(width / cell) + 2
  const ch = Math.floor(height / cell) + 2
  let state = seed >>> 0
  const random = () => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const coarse = Float32Array.from({ length: cw * ch }, () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()))
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const fy = (y * (ch - 1.001)) / Math.max(1, height - 1)
    const y0 = Math.floor(fy)
    const ty = fy - y0
    for (let x = 0; x < width; x++) {
      const fx = (x * (cw - 1.001)) / Math.max(1, width - 1)
      const x0 = Math.floor(fx)
      const tx = fx - x0
      const a = coarse[y0 * cw + x0]!
      const b = coarse[y0 * cw + x0 + 1]!
      const c = coarse[(y0 + 1) * cw + x0]!
      const d = coarse[(y0 + 1) * cw + x0 + 1]!
      out[y * width + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
    }
  }
  return out
}
