import sharp from 'sharp'
import { z } from 'zod'
import { u8ToLinear } from '../colour.js'
import { option } from '../options.js'
import { task } from '../pipeline.js'

/** Where the fill's cut may land: the middle, or the part sharp finds most detailed. */
export const FILL_CROPS = ['centre', 'entropy', 'attention'] as const
export type FillCrop = (typeof FILL_CROPS)[number]

/** sharp's position for a crop: `centre` by name, the two strategies by their numbers. */
const POSITION: Record<FillCrop, number | 'centre'> = {
  centre: 'centre',
  entropy: sharp.strategy.entropy,
  attention: sharp.strategy.attention,
}

/**
 * Layout `fill` (Frame's imaging/layout.py): the picture covers the whole
 * screen; what does not fit is cut off, where `strategy` says: the middle, or
 * (sharp's strategies, fit cover) the part of the picture with the most
 * detail (`entropy`) or most like a subject (`attention`).
 */
export const fill = task({
  name: 'fill',
  targets: ['panel', 'view'],
  options: {
    strategy: option({
      label: 'Crop',
      description: 'Where the part that does not fit is cut from',
      schema: z.enum(FILL_CROPS),
      default: 'entropy',
      levels: ['entry'],
      ui: 'main',
      labels: { centre: 'The middle', entropy: 'The most detailed part', attention: 'Most like a subject' },
    }),
  },
  apply: async (render, values) => {
    const { data, info } = await sharp(render.source)
      .rotate()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .resize({ width: render.width, height: render.height, fit: sharp.fit.cover, position: POSITION[values.strategy] })
      .raw()
      .toBuffer({ resolveWithObject: true })
    render.picture = { width: info.width, height: info.height, data: u8ToLinear(data as Uint8Array<ArrayBuffer>) }
    render.window = { x: 0, y: 0, w: render.width, h: render.height }
  },
})
