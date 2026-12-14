import sharp, { type JpegOptions } from 'sharp'
import { linearToU8 } from '../colour.js'
import type { Task } from '../pipeline.js'

/** 4:4:4: subsampling would smear single-pixel ink dots. */
export const VIEW_JPEG = { quality: 92, chromaSubsampling: '4:4:4' } as const
/** The panel's copy, at Frame's quality: the mat's ink dots come through. */
export const PANEL_JPEG = { quality: 95, chromaSubsampling: '4:4:4' } as const

/** The screen as a JPEG: the surround (the mat), with the picture in its window. */
export const jpeg =
  (options: JpegOptions): Task =>
  async (render) => {
    const { width, height, picture, window: win, surround } = render
    const raw = Buffer.alloc(width * height * 3)
    if (surround) for (let i = 0; i < raw.length; i++) raw[i] = linearToU8(surround.data[i]!)
    for (let y = 0; y < picture.height; y++) {
      const to = ((win.y + y) * width + win.x) * 3
      const from = y * picture.width * 3
      for (let i = 0; i < picture.width * 3; i++) raw[to + i] = linearToU8(picture.data[from + i]!)
    }
    render.jpeg = await sharp(raw, { raw: { width, height, channels: 3 } })
      .jpeg(options)
      .toBuffer()
  }
