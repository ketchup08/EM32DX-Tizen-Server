import { createRequire } from 'node:module'
import sharp from 'sharp'
import { z } from 'zod'
import { clamp01, oklab, oklabToLinear, type Rgb } from '../colour.js'
import { option } from '../options.js'
import { type Image, task, type Window } from '../pipeline.js'
import { gaussianBlur } from './sharpen.js'
import { PIXEL_PITCH_MM } from './mat.js'

export const CAPTION_CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type CaptionCorner = (typeof CAPTION_CORNERS)[number]

/** Shipped with the server: its Docker image has no fonts. Latin, Greek and Cyrillic, among others; no Chinese, Japanese or Korean. */
const FONT_FILE = createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf')
const FONT = 'DejaVu Sans'
/** The distance to the picture's edges, as a share of the text's size. */
const INSET = 1
/** How far round a pixel of the text the picture counts for it, as a share of the text's size: about a letter. Less, and fine texture breaks the letters up. */
const NEAR = 0.25
/** Where the picture round it is lighter than this (OKLab lightness) the text is darker, elsewhere lighter: a bit over half, as the panel's inks show mid-tones darker than the file has them. */
const LIGHT = 0.6
/** Where the lightness round the text varies (standard deviation, `spread` or more), the text is this much stronger: at the default strength, black or white. */
const BUSY = { spread: 0.2, boost: 0.45 }

/**
 * A small line of text in a corner of the picture, as prints have their
 * copyright notice. Drawn in the picture's own colours, darkened where
 * it is light and lightened where it is dark by `strength`, so it is there to
 * be found, not to catch the eye. Each pixel goes by the picture close round
 * it: a text over light and dark parts changes with them, even in a letter. On the picture itself, not the mat, and after
 * the grading and the shadow, which would change its contrast; in the panel's
 * copy without soft edges, which its dithering would lose. Nothing without a
 * text.
 */
export const caption = task({
  name: 'caption',
  targets: ['panel', 'view'],
  options: {
    text: option({
      label: 'Caption',
      description: 'A small text in a corner of the picture, like a copyright notice on a print',
      schema: z.string().max(200),
      default: '',
      levels: ['entry'],
      ui: 'main',
    }),
    corner: option({
      label: 'Caption corner',
      description: "The picture's corner the caption is in",
      schema: z.enum(CAPTION_CORNERS),
      default: 'bottom-right',
      levels: ['panel', 'entry'],
      ui: 'advanced',
      labels: { 'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left', 'top-right': 'Top right', 'top-left': 'Top left' },
    }),
    size: option({
      label: 'Caption size',
      unit: 'mm',
      description: "The caption's font size on the panel",
      schema: z.number().min(3).max(30),
      default: 4,
      levels: ['panel', 'entry'],
      ui: 'advanced',
    }),
    strength: option({
      label: 'Caption strength',
      unit: '%',
      description: 'How far the picture is darkened or lightened where the caption is: low is discreet, 100 is black or white',
      schema: z.number().min(10).max(100),
      default: 70, // fainter, a 4 mm text gets lost in the panel's dithering
      levels: ['panel', 'entry'],
      ui: 'advanced',
    }),
  },
  apply: async (render, values) => {
    const text = printable(values.text)
    if (!text) return
    const { picture } = render
    const size = Math.round(values.size / PIXEL_PITCH_MM)
    const inset = Math.round(size * INSET)
    const room = { w: picture.width - 2 * inset, h: picture.height - 2 * inset }
    if (room.w < size || room.h < size) return // a picture too small for any text
    const [vertical, side] = values.corner.split('-') as ['top' | 'bottom', 'left' | 'right']

    const ink = await sharp({
      text: { text: escapeMarkup(text), font: `${FONT} ${size}`, fontfile: FONT_FILE, dpi: 72, width: room.w, align: side, wrap: 'word-char' },
    })
      .extractChannel(0)
      .raw()
      .toBuffer({ resolveWithObject: true })
      .catch((err: Error) => {
        // Only blanks of some kind (U+2800): the picture is still shown, without a caption.
        if (err.message.includes('no text to render')) return null
        throw err
      })
    if (!ink) return
    // More lines than the picture is high: the last ones are left out.
    const box: Window = { x: 0, y: 0, w: Math.min(ink.info.width, room.w), h: Math.min(ink.info.height, room.h) }
    box.x = side === 'left' ? inset : picture.width - inset - box.w
    box.y = vertical === 'top' ? inset : picture.height - inset - box.h

    // The picture close round each pixel of the text: its mean colour in OKLab, and how much its lightness varies.
    const near = surroundings(picture, { x: box.x - inset, y: box.y - inset, w: box.w + 2 * inset, h: box.h + 2 * inset }, size * NEAR)
    const rgb: Rgb = [0, 0, 0]
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const cover = ink.data[y * ink.info.width + x]! / 255
        const drawn = render.target === 'panel' ? Math.round(cover) : cover
        if (!drawn) continue
        const p = (y + inset) * (box.w + 2 * inset) + x + inset
        const l = near.l[p]!
        const goal = l > LIGHT ? 0 : 1
        const busy = clamp01(near.spread[p]! / BUSY.spread)
        const share = Math.min(1, (values.strength / 100) * (1 + BUSY.boost * busy))
        oklabToLinear(l + (goal - l) * share, near.a[p]! * (1 - share), near.b[p]! * (1 - share), rgb)
        const at = ((box.y + y) * picture.width + box.x + x) * 3
        for (let c = 0; c < 3; c++) picture.data[at + c] = picture.data[at + c]! * (1 - drawn) + clamp01(rgb[c]!) * drawn
      }
    }
  },
})

/** The text without control and other invisible characters, which would draw nothing. */
const printable = (text: string): string => text.replace(/[^\P{C}\n]/gu, '').trim()

/** sharp reads its text as Pango markup. */
const escapeMarkup = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The picture's mean OKLab colour round each pixel of `area` (within `sigma` pixels or so), and the standard deviation of its lightness there. */
function surroundings(picture: Image, area: Window, sigma: number): Record<'l' | 'a' | 'b' | 'spread', Float32Array> {
  const n = area.w * area.h
  const [l, a, b, l2] = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  const lab: Rgb = [0, 0, 0]
  for (let y = 0; y < area.h; y++) {
    for (let x = 0; x < area.w; x++) {
      const at = ((area.y + y) * picture.width + area.x + x) * 3
      const p = y * area.w + x
      oklab(picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!, lab)
      l[p] = lab[0]
      a[p] = lab[1]
      b[p] = lab[2]
      l2[p] = lab[0] ** 2
    }
  }
  const mean = (channel: Float32Array) => gaussianBlur(channel, area.w, area.h, sigma)
  const near = { l: mean(l), a: mean(a), b: mean(b), spread: mean(l2) }
  for (let p = 0; p < n; p++) near.spread[p] = Math.sqrt(Math.max(0, near.spread[p]! - near.l[p]! ** 2))
  return near
}
