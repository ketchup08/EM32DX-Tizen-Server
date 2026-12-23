/*
 * Fill's crop by hand (render/tasks/fill.ts, `layout.fill.area`): a part of
 * the picture in shares of its width and height (0 to 1), of the screen's
 * shape. Its size is a share of the largest such part (`scale`), its place
 * anywhere inside the picture.
 */

export interface Area {
  x: number
  y: number
  w: number
  h: number
}

interface Size {
  width: number
  height: number
}

/** The share the area keeps at the smallest: a tenth of the largest. */
export const MIN_SCALE = 0.1

/** The largest area of the screen's shape the picture holds, centred: what fill cuts in the middle. */
export function largestArea(picture: Size, screen: Size): Area {
  // In shares, w / h = (screen's aspect) / (picture's aspect).
  const ratio = screen.width / screen.height / (picture.width / picture.height)
  const [w, h] = ratio <= 1 ? [ratio, 1] : [1, 1 / ratio]
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
}

/** How large `area` is, as a share of the largest (MIN_SCALE to 1). */
export function scaleOf(area: Area, picture: Size, screen: Size): number {
  return clamp(area.w / largestArea(picture, screen).w, MIN_SCALE, 1)
}

/** An area of `scale` with its middle at (`cx`, `cy`), as near as it fits inside the picture. */
export function areaAt(cx: number, cy: number, scale: number, picture: Size, screen: Size): Area {
  const max = largestArea(picture, screen)
  const s = clamp(scale, MIN_SCALE, 1)
  const w = max.w * s
  const h = max.h * s
  return rounded({ x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h })
}

/** `area` moved by (`dx`, `dy`), in shares, kept inside the picture. */
export function moved(area: Area, dx: number, dy: number): Area {
  return rounded({ ...area, x: clamp(area.x + dx, 0, 1 - area.w), y: clamp(area.y + dy, 0, 1 - area.h) })
}

/** `area` at `scale`, about its middle. */
export function scaled(area: Area, scale: number, picture: Size, screen: Size): Area {
  return areaAt(area.x + area.w / 2, area.y + area.h / 2, scale, picture, screen)
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
// Rounded down to 5 places, so x + w never passes 1.
const round = (v: number) => Math.floor(v * 1e5) / 1e5
const rounded = (a: Area): Area => ({ x: round(a.x), y: round(a.y), w: round(a.w), h: round(a.h) })
