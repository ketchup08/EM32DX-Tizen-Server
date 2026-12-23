import sharp from 'sharp'
import { z } from 'zod'
import { u8ToLinear } from '../colour.js'
import { option } from '../options.js'
import { task } from '../pipeline.js'

/** Where the fill's cut may land: the middle, the part sharp finds most detailed or most like a subject, or a part chosen by hand (`area`). */
export const FILL_CROPS = ['centre', 'entropy', 'attention', 'manual'] as const
export type FillCrop = (typeof FILL_CROPS)[number]

/** sharp's position for a crop: `centre` by name, the two strategies by their numbers (by hand: the area is cut out first). */
const POSITION: Record<FillCrop, number | 'centre'> = {
  centre: 'centre',
  entropy: sharp.strategy.entropy,
  attention: sharp.strategy.attention,
  manual: 'centre',
}

/** A part of the picture, upright (EXIF's turn applied), in shares of its width and height: 0 to 1. */
export const fillArea = z
  .strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) })
  .refine((a) => a.x + a.w <= 1.000001 && a.y + a.h <= 1.000001, 'the area lies outside the picture')
export type FillArea = z.output<typeof fillArea>

/** The area in whole pixels of a picture of `size`: at least one, inside it. */
export function areaPixels(area: FillArea, size: { width: number; height: number }): { left: number; top: number; width: number; height: number } {
  const left = Math.min(size.width - 1, Math.round(area.x * size.width))
  const top = Math.min(size.height - 1, Math.round(area.y * size.height))
  const width = Math.max(1, Math.min(size.width - left, Math.round(area.w * size.width)))
  const height = Math.max(1, Math.min(size.height - top, Math.round(area.h * size.height)))
  return { left, top, width, height }
}

/**
 * Layout `fill` (Frame's imaging/layout.py): the picture covers the whole
 * screen; what does not fit is cut off, where `strategy` says: the middle,
 * (sharp's strategies, fit cover) the part of the picture with the most
 * detail (`entropy`) or most like a subject (`attention`), or by hand
 * (`manual`): the `area` chosen is cut out and covers the screen (an area
 * not of the screen's shape is cut again, in its middle; no area: the middle).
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
      labels: { centre: 'The middle', entropy: 'The most detailed part', attention: 'Most like a subject', manual: 'Chosen by hand' },
    }),
    area: option({
      label: 'Crop area',
      description: 'The part of the picture shown, with the crop chosen by hand: its left, top, width and height, in shares of the picture (0 to 1)',
      schema: fillArea.nullable(),
      default: null,
      levels: ['entry'],
      ui: 'api',
    }),
  },
  apply: async (render, values) => {
    let source = sharp(render.source).rotate()
    if (values.strategy === 'manual' && values.area) {
      // Turned upright first, then cut: the area is of the picture as it is seen.
      const { data, info } = await sharp(render.source).rotate().raw().toBuffer({ resolveWithObject: true })
      source = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).extract(areaPixels(values.area, info))
    }
    const { data, info } = await source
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
