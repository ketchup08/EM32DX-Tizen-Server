import sharp from 'sharp'
import { u8ToLinear } from '../colour.js'
import { task } from '../pipeline.js'

/**
 * Layout `fill` (Frame's imaging/layout.py): the picture covers the whole
 * screen; what does not fit is cut off. The cut is placed by sharp's entropy
 * strategy (fit cover, position entropy): the crop lands on the part of the
 * picture with the most detail, not the middle of it.
 */
export const fill = task({
  name: 'fill',
  targets: ['panel', 'view'],
  options: {},
  apply: async (render) => {
    const { data, info } = await sharp(render.source)
      .rotate()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .resize({ width: render.width, height: render.height, fit: sharp.fit.cover, position: sharp.strategy.entropy })
      .raw()
      .toBuffer({ resolveWithObject: true })
    render.picture = { width: info.width, height: info.height, data: u8ToLinear(data) }
    render.window = { x: 0, y: 0, w: render.width, h: render.height }
  },
})
