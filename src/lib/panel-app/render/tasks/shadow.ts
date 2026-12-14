import type { Task } from '../pipeline.js'

/** The board's shadow on the picture, as a share of the screen's short side. */
export const SHADOW = 0.006

/**
 * The mat's shadow on the picture, under the window's top and left edges
 * (where there is board), in linear light. After the grading, which would
 * pull a shadow on a light picture back to paper white. Nothing without a mat.
 */
export const shadow = (): Task => (render) => {
  if (!render.mat) return
  const { picture, window: win } = render
  const size = Math.max(3, Math.round(Math.min(render.width, render.height) * SHADOW))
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
}
