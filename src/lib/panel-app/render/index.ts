import type { Presentation } from '../presentation.js'
import { choose } from './choose.js'
import { newRender, type Target } from './pipeline.js'
import { crease } from './tasks/crease.js'
import { fill } from './tasks/fill.js'
import { grade } from './tasks/grade.js'
import { grain } from './tasks/grain.js'
import { ink } from './tasks/ink.js'
import { jpeg } from './tasks/jpeg.js'
import { lift } from './tasks/lift.js'
import { mat } from './tasks/mat.js'
import { shadow } from './tasks/shadow.js'
import { sharpen } from './tasks/sharpen.js'
import { type Overrides, type PipelineValues, resolve } from './values.js'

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
 */

export type { Target } from './pipeline.js'
export { matWindow, PIXEL_PITCH_MM } from './tasks/mat.js'
export { LIFT_MOST, liftForLux } from './tasks/lift.js'

/** How the picture is laid out: covering the screen, or in a passe-partout. */
export const layout = choose('layout', { label: 'How the picture is shown', default: 'mat', levels: ['entry'], ui: 'main' }, { fill, mat })

export const PIPELINE = [layout, lift, sharpen, grade, shadow, grain, ink, crease, jpeg] as const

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
 * A presentation and the room's light as overrides: until the entries and
 * the panels store their options (proposal 14, step 4).
 */
export function overridesOf(presentation: Presentation, roomLux: number | null = null): RenderOverrides {
  const shown: RenderOverrides['layout'] =
    presentation.presentationType === 'fill' ? { type: 'fill' } : { type: 'mat', mat: presentation.presentationConfig }
  return { layout: shown, lift: { roomLux } }
}

export interface RenderOptions {
  target?: Target
  /** The light at the panel, for its copy (liftForLux); null: no lift. */
  roomLux?: number | null
}

/**
 * The picture laid out on a screen of `width` x `height` in `presentation`,
 * upright, as a JPEG for the target. The app's page follows the screen's
 * rotation, so it is shown as it is.
 */
export function renderPicture(source: Uint8Array, presentation: Presentation, width: number, height: number, options: RenderOptions = {}): Promise<Buffer> {
  const target = options.target ?? 'view'
  return render(source, target, { width, height }, resolveValues(target, overridesOf(presentation, options.roomLux ?? null)))
}
