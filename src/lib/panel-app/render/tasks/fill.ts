import sharp from 'sharp'
import { u8ToLinear } from '../colour.js'
import type { Image, Task } from '../pipeline.js'

/**
 * The source at `width` x `height`: turned upright by its EXIF orientation,
 * on white where it is transparent, resized in linear light.
 */
export async function scaled(source: Uint8Array, width: number, height: number, fit: 'cover' | 'fill'): Promise<Image> {
  const raw = await sharp(source)
    .rotate()
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .gamma()
    .resize(width, height, { fit, position: 'centre' })
    .removeAlpha()
    .raw()
    .toBuffer()
  return { width, height, data: u8ToLinear(raw) }
}

/**
 * Layout `fill` (Frame's imaging/layout.py): the picture covers the whole
 * screen; what does not fit is cut off evenly on both sides.
 *
 * Not ported: Frame's automatic crop.
 */
export const fill = (): Task => async (render) => {
  render.picture = await scaled(render.source, render.width, render.height, 'cover')
  render.window = { x: 0, y: 0, w: render.width, h: render.height }
}
