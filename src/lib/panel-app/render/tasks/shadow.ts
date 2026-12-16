import { z } from 'zod'
import { option } from '../options.js'
import { task } from '../pipeline.js'

/**
 * The mat's shadow on the picture, under the window's top and left edges
 * (where there is board), in linear light. After the grading, which would
 * pull a shadow on a light picture back to paper white. Nothing without a mat.
 */
export const shadow = task({
  name: 'shadow',
  targets: ['panel', 'view'],
  options: {
    size: option({
      label: "The mat's shadow",
      description: "Its width, as a share of the screen's short side (at least 3 pixels)",
      schema: z.number().min(0).max(0.05),
      default: 0.006,
      levels: ['panel', 'entry'],
      ui: 'api',
    }),
  },
  apply: (render, values) => {
    if (!render.mat) return
    const { picture, window: win } = render
    const size = Math.max(3, Math.round(Math.min(render.width, render.height) * values.size))
    const ramp = (i: number) => 0.78 + (0.22 * i) / Math.max(1, size - 1)
    for (let y = 0; y < picture.height; y++) {
      for (let x = 0; x < picture.width; x++) {
        let f = 1
        if (win.y > 0 && y < size) f *= ramp(y)
        if (win.x > 0 && x < size) f *= ramp(x)
        if (f === 1) continue
        const at = (y * picture.width + x) * 3
        for (let c = 0; c < 3; c++) picture.data[at + c]! *= f
      }
    }
  },
})
