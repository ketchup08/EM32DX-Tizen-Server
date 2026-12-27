import { createRequire } from 'node:module'
import sharp from 'sharp'
import { z } from 'zod'
import { clamp01, oklab, oklabToLinear, type Rgb } from '../colour.js'
import { option } from '../options.js'
import { task, type Window } from '../pipeline.js'
import { PIXEL_PITCH_MM } from './mat.js'

export const CAPTION_CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type CaptionCorner = (typeof CAPTION_CORNERS)[number]

/** Shipped with the server: its Docker image has no fonts. Latin, Greek and Cyrillic, among others; no Chinese, Japanese or Korean. */
const FONT_FILE = createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf')
const FONT = 'DejaVu Sans'
/** The distance to the picture's edges, as a share of the text's size. */
const INSET = 1
/** Backgrounds lighter than this (OKLab lightness) get darker text, others lighter: more than halfway, as the panel's inks show mid-tones darker than the file has them. */
const LIGHT = 0.7

/**
 * A small line of text in a corner of the picture, as prints have their
 * copyright notice. Drawn with the picture's own pixels, darkened in a light
 * corner and lightened in a dark one by `strength`, so it is there to be
 * found, not to catch the eye. On the picture itself, not the mat, and after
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

    // Toward black or white in OKLab, evenly to the eye; one way for the whole text, so it reads as one.
    const goal = lightness(picture.data, picture.width, box) > LIGHT ? 0 : 1
    const lab: Rgb = [0, 0, 0]
    const rgb: Rgb = [0, 0, 0]
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const cover = ink.data[y * ink.info.width + x]! / 255
        const share = ((render.target === 'panel' ? Math.round(cover) : cover) * values.strength) / 100
        if (!share) continue
        const at = ((box.y + y) * picture.width + box.x + x) * 3
        oklab(picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!, lab)
        oklabToLinear(lab[0] + (goal - lab[0]) * share, lab[1] * (1 - share), lab[2] * (1 - share), rgb)
        for (let c = 0; c < 3; c++) picture.data[at + c] = clamp01(rgb[c]!)
      }
    }
  },
})

/** The text without control and other invisible characters, which would draw nothing. */
const printable = (text: string): string => text.replace(/[^\P{C}\n]/gu, '').trim()

/** sharp reads its text as Pango markup. */
const escapeMarkup = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The mean OKLab lightness of a part of the picture. */
function lightness(data: Float32Array, width: number, { x, y, w, h }: Window): number {
  const lab: Rgb = [0, 0, 0]
  let sum = 0
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      const at = (j * width + i) * 3
      sum += oklab(data[at]!, data[at + 1]!, data[at + 2]!, lab)[0]
    }
  }
  return sum / (w * h)
}
