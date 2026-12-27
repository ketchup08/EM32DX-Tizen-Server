import type { z } from 'zod'
import { choose } from './choose.js'
import { describe, type OptionInfo } from './describe.js'
import type { Target } from './options.js'
import { newRender } from './pipeline.js'
import { caption } from './tasks/caption.js'
import { crease } from './tasks/crease.js'
import { autoPick, AUTO_SHARES } from './tasks/auto.js'
import { fill } from './tasks/fill.js'
import { grade } from './tasks/grade.js'
import { grain } from './tasks/grain.js'
import { ink } from './tasks/ink.js'
import { jpeg } from './tasks/jpeg.js'
import { lift } from './tasks/lift.js'
import { mat } from './tasks/mat.js'
import { shadow } from './tasks/shadow.js'
import { sharpen } from './tasks/sharpen.js'
import { canonical } from '../../canonical.js'
import { activeOnly, layered, type Overrides, overridesSchema, type PipelineValues, readOverrides, readValues, resolve } from './values.js'

/*
 * Renders a picture for the screen, as Frame does (imaging/pipeline.py): the
 * tasks of PIPELINE in order, each that runs for the target, with its values.
 *
 * - The web UI's view (the preview): the layout, the mat's shadow, the JPEG;
 *   the picture's own colours and the boards' nominal ones.
 * - The panel's copy: the picture lifted for a dim room, sharpened and graded
 *   for its inks (it dithers the picture itself), the mat's shadow on it, and
 *   the mat in pure inks with paper grain and the crease, which the panel
 *   keeps 1:1. Mat-only tasks do nothing after `fill`.
 * - Both: the picture's caption, in one of its corners.
 */

export type { Target } from './options.js'
export type { OptionInfo, OptionInput } from './describe.js'
export { matWindow, PIXEL_PITCH_MM } from './tasks/mat.js'
export { LIFT_MOST, liftForLux } from './room-light.js'

/** How the picture is laid out: covering the screen, in a passe-partout, or — the default — as the picture asks (`auto`, tasks/auto.ts). */
export const layout = choose(
  'layout',
  {
    label: 'How the picture is shown',
    description: 'Auto: fill when the crop of fill would keep nearly all of the picture, mat otherwise',
    default: 'auto',
    levels: ['entry'],
    ui: 'main',
    labels: { fill: 'Fill the screen', mat: 'Passe-partout', auto: 'Auto' },
  },
  { fill, mat },
  { options: AUTO_SHARES, auto: { value: 'auto', pick: autoPick } },
)

export const PIPELINE = [layout, lift, sharpen, grade, shadow, grain, ink, crease, caption, jpeg] as const

/** Every option, described for clients (GET /api/render-options). */
export const RENDER_OPTIONS: OptionInfo[] = describe(PIPELINE)

/** Every task's values, by task name: `{ layout: { type, mat: { colour, margin, bevel } }, lift: { roomLux }, … }`. */
export type RenderValues = PipelineValues<typeof PIPELINE>
export type RenderOverrides = Overrides<RenderValues>

/** The picture laid out on a screen of `size`, upright, as a JPEG for `target`, with `values` (resolveValues). */
export async function render(source: Uint8Array, target: Target, size: { width: number; height: number }, values: RenderValues): Promise<Buffer> {
  const r = newRender(source, target, size.width, size.height)
  for (const t of PIPELINE) if (t.targets.includes(target)) await t.apply(r, values[t.name] as never)
  if (!r.jpeg) throw new Error('the pipeline made no file')
  return r.jpeg
}

/** The values for `target`: the defaults with `layers` over them, in order. */
export const resolveValues = (target: Target, ...layers: RenderOverrides[]): RenderValues => resolve(PIPELINE, target, ...layers)

/**
 * Options as stored or sent: overrides of the defaults. The panel's (its
 * room, its look) and an entry's (how its picture is shown) are checked
 * against the options of that level; a request (a preview) may override any.
 */
export type RenderOptions = RenderOverrides

export const entryOptionsSchema = overridesSchema(PIPELINE, 'entry') as z.ZodType<RenderOptions>
export const panelOptionsSchema = overridesSchema(PIPELINE, 'panel') as z.ZodType<RenderOptions>
export const requestOptionsSchema = overridesSchema(PIPELINE) as z.ZodType<RenderOptions>

/** Filling the screen: how the default pictures are shown. */
export const FILL_OPTIONS: RenderOptions = { layout: { type: 'fill' } }

/** An entry's options as stored (or in the copy the panel follows), read leniently: what is not valid any more is dropped. */
export const readEntryOptions = (raw: unknown): RenderOptions => readOverrides(PIPELINE, 'entry', raw) as RenderOptions
/** The panel's options as stored, read leniently. */
export const readPanelOptions = (raw: unknown): RenderOptions => readOverrides(PIPELINE, 'panel', raw) as RenderOptions

/** Options as they are kept: without the settings of a layout not chosen. */
export const activeOptions = (options: RenderOptions): RenderOptions => activeOnly(PIPELINE, options as Record<string, unknown>) as RenderOptions

/** `over` put over `base`, object by object, as the layers resolve — e.g. a playlist entry's options over its scheduler entry's. */
export const layeredOptions = (base: RenderOptions, over: RenderOptions): RenderOptions =>
  layered(base as Record<string, unknown>, over as Record<string, unknown>) as RenderOptions

/** Whether two sets of options render a picture the same (for the panel). */
export const sameOptions = (a: RenderOptions, b: RenderOptions): boolean =>
  canonical(readValues(PIPELINE, 'panel', resolveValues('panel', a))) === canonical(readValues(PIPELINE, 'panel', resolveValues('panel', b)))
