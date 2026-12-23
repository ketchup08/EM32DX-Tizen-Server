import { describe, expect, it } from 'vitest'
import { areaAt, largestArea, moved, scaled, scaleOf } from '../../web/src/crop.js'

const WIDE = { width: 2560, height: 1440 }

describe('the crop by hand', () => {
  it('starts as the largest area of the screen’s shape, centred', () => {
    // A square picture on a wide screen: all its width, 9/16 of its height.
    expect(largestArea({ width: 100, height: 100 }, WIDE)).toEqual({ x: 0, y: 0.21875, w: 1, h: 0.5625 })
    // A very wide picture: all its height.
    const a = largestArea({ width: 400, height: 100 }, WIDE)
    expect(a.h).toBe(1)
    expect(a.w).toBeCloseTo(0.4444, 4)
  })

  it('stays inside the picture when moved or sized', () => {
    const picture = { width: 100, height: 100 }
    const half = areaAt(0.5, 0.5, 0.5, picture, WIDE)
    expect(half.w).toBeCloseTo(0.5)
    expect(scaleOf(half, picture, WIDE)).toBeCloseTo(0.5)
    const corner = moved(half, 2, 2)
    expect(corner.x + corner.w).toBeLessThanOrEqual(1)
    expect(corner.y + corner.h).toBeLessThanOrEqual(1)
    // Grown at the corner: pushed back inside.
    const grown = scaled(corner, 1, picture, WIDE)
    expect(grown.x).toBeGreaterThanOrEqual(0)
    expect(grown.x + grown.w).toBeLessThanOrEqual(1)
    expect(grown.y + grown.h).toBeLessThanOrEqual(1)
  })
})
