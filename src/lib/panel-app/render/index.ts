import type { Presentation } from '../presentation.js'
import { newRender, runPipeline, type Target, type Task } from './pipeline.js'
import { crease } from './tasks/crease.js'
import { fill } from './tasks/fill.js'
import { grade } from './tasks/grade.js'
import { grain } from './tasks/grain.js'
import { ink } from './tasks/ink.js'
import { lift } from './tasks/lift.js'
import { PANEL_JPEG, VIEW_JPEG, jpeg } from './tasks/jpeg.js'
import { mat } from './tasks/mat.js'
import { shadow } from './tasks/shadow.js'
import { sharpen } from './tasks/sharpen.js'

/*
 * Renders a picture for the screen, as Frame does (imaging/pipeline.py): a
 * layout task (fill or mat), then the target's tasks in order. Mat-only
 * tasks do nothing after `fill`.
 */

export type { Target } from './pipeline.js'
export { matWindow, PIXEL_PITCH_MM } from './tasks/mat.js'
export { LIFT_MOST, liftForLux } from './tasks/lift.js'

export interface RenderOptions {
  target?: Target
  /** The room's shadow lift for the panel (liftForLux); 0: none. */
  lift?: number
}

const PIPELINES: Record<Target, (options: RenderOptions) => readonly Task[]> = {
  /** The web UI's view: the picture's own colours, the boards' nominal ones. */
  view: () => [shadow(), jpeg(VIEW_JPEG)],
  /**
   * What the panel gets: the picture lifted for a dim room, sharpened and
   * graded for its inks (it dithers the picture itself), the mat's shadow on
   * it, and the mat in pure inks with paper grain and the crease, which the
   * panel keeps 1:1.
   */
  panel: (o) => [lift(o.lift ?? 0), sharpen(), grade(), shadow(), grain(), ink(), crease(), jpeg(PANEL_JPEG)],
}

function layout(presentation: Presentation): Task {
  return presentation.presentationType === 'fill' ? fill() : mat(presentation.presentationConfig)
}

/**
 * The picture laid out on a screen of `width` x `height`, upright, as a JPEG
 * for the target. The app's page follows the screen's rotation, so it is
 * shown as it is.
 */
export async function renderPicture(
  source: Uint8Array,
  presentation: Presentation,
  width: number,
  height: number,
  options: RenderOptions = {},
): Promise<Buffer> {
  const target = options.target ?? 'view'
  const render = await runPipeline([layout(presentation), ...PIPELINES[target](options)], newRender(source, target, width, height))
  if (!render.jpeg) throw new Error('the pipeline made no file')
  return render.jpeg
}
