import sharp from 'sharp'
import { z } from 'zod'
import { linearToU8 } from '../colour.js'
import { option } from '../options.js'
import { task } from '../pipeline.js'

/**
 * The screen as a JPEG: the surround (the mat), with the picture in its
 * window. 4:4:4: subsampling would smear single-pixel ink dots.
 */
export const jpeg = task({
  name: 'jpeg',
  targets: ['panel', 'view'],
  options: {
    quality: option({
      label: 'JPEG quality',
      description: "The panel's copy at Frame's quality, so the mat's ink dots come through",
      schema: z.number().int().min(50).max(100),
      default: (target) => (target === 'panel' ? 95 : 92),
      levels: ['panel'],
      ui: 'api',
    }),
  },
  apply: async (render, { quality }) => {
    const { width, height, picture, window: win, surround } = render
    const raw = Buffer.alloc(width * height * 3)
    if (surround) for (let i = 0; i < raw.length; i++) raw[i] = linearToU8(surround.data[i]!)
    for (let y = 0; y < picture.height; y++) {
      const to = ((win.y + y) * width + win.x) * 3
      const from = y * picture.width * 3
      for (let i = 0; i < picture.width * 3; i++) raw[to + i] = linearToU8(picture.data[from + i]!)
    }
    render.jpeg = await sharp(raw, { raw: { width, height, channels: 3 } })
      .jpeg({ quality, chromaSubsampling: '4:4:4' })
      .toBuffer()
  },
})
