import { render, type RenderOptions, resolveValues, type Target } from '../../src/lib/panel-app/render/index.js'

/** A picture rendered on a screen of `width` x `height` with an entry's `options`, for `target` (default the view), in a room with `roomLux`. */
export function renderWith(
  source: Uint8Array,
  options: RenderOptions,
  width: number,
  height: number,
  { target = 'view', roomLux = null }: { target?: Target; roomLux?: number | null } = {},
): Promise<Buffer> {
  return render(source, target, { width, height }, resolveValues(target, { lift: { roomLux } }, options))
}
