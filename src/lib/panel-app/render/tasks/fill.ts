import { task } from '../pipeline.js'
import { decode, scaled } from '../resample.js'

/**
 * Layout `fill` (Frame's imaging/layout.py): the picture covers the whole
 * screen; what does not fit is cut off evenly on both sides.
 *
 * Not ported: Frame's automatic crop.
 */
export const fill = task({
  name: 'fill',
  targets: ['panel', 'view'],
  options: {},
  apply: async (render) => {
    render.picture = scaled(await decode(render.source), render.width, render.height)
    render.window = { x: 0, y: 0, w: render.width, h: render.height }
  },
})
