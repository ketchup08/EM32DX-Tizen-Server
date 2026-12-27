import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { RenderOptions, Target } from '../../../src/lib/panel-app/render/index.js'
import type { CaptionCorner } from '../../../src/lib/panel-app/render/tasks/caption.js'
import { FILL, matIn } from '../../helpers/panel-app.js'
import { renderWith } from '../../helpers/render.js'

const [W, H] = [800, 450]
const plain = (grey: number) =>
  sharp({ create: { width: W, height: H, channels: 3, background: { r: grey, g: grey, b: grey } } }).png().toBuffer()

const pixels = async (source: Buffer, options: RenderOptions, target: Target = 'view') =>
  sharp(await renderWith(source, options, W, H, { target })).greyscale().raw().toBuffer()

/** The box round the pixels a caption changes, and the darkest and lightest of them; null when it changes nothing. */
async function drawn(source: Buffer, caption: RenderOptions['caption'], options: RenderOptions = FILL, target: Target = 'view') {
  const [before, after] = await Promise.all([pixels(source, options, target), pixels(source, { ...options, caption }, target)])
  const box = { left: W, top: H, right: -1, bottom: -1, min: 255, max: 0 }
  after.forEach((v, p) => {
    if (Math.abs(v - before[p]!) < 40) return
    const [x, y] = [p % W, Math.floor(p / W)]
    Object.assign(box, { left: Math.min(box.left, x), right: Math.max(box.right, x), top: Math.min(box.top, y), bottom: Math.max(box.bottom, y) })
    Object.assign(box, { min: Math.min(box.min, v), max: Math.max(box.max, v) })
  })
  return box.right < 0 ? null : box
}

describe('the caption', () => {
  it('is in the corner chosen, small, off the edges', async () => {
    const source = await plain(200)
    const at = async (corner?: CaptionCorner) => (await drawn(source, { text: '© 2026 Jane Doe', ...(corner && { corner }) }))!
    for (const [corner, right, bottom] of [
      [undefined, true, true],
      ['bottom-left', false, true],
      ['top-right', true, false],
      ['top-left', false, false],
    ] as const) {
      const box = await at(corner)
      expect(right ? W - 1 - box.right : box.left).toBeGreaterThan(8)
      expect(right ? W - 1 - box.right : box.left).toBeLessThan(30)
      expect(bottom ? H - 1 - box.bottom : box.top).toBeGreaterThan(8)
      expect(bottom ? H - 1 - box.bottom : box.top).toBeLessThan(30)
      expect(box.right - box.left).toBeLessThan(W / 2)
      expect(box.bottom - box.top).toBeLessThan(40)
    }
  })

  it('is black on a light picture and white on a dark one at full strength, for both targets', async () => {
    for (const target of ['view', 'panel'] as const) {
      expect((await drawn(await plain(200), { text: 'Lofoten', strength: 100 }, FILL, target))!.min).toBeLessThan(15)
      expect((await drawn(await plain(40), { text: 'Lofoten', strength: 100 }, FILL, target))!.max).toBeGreaterThan(240)
    }
  })

  it('only darkens a light picture or lightens a dark one, less with less strength, with nothing round the text', async () => {
    for (const [grey, way] of [[200, -1], [40, 1]] as const) {
      const source = await plain(grey)
      const before = await pixels(source, FILL)
      const most = async (strength: number) => {
        const after = await pixels(source, { ...FILL, caption: { text: 'Lofoten', strength } })
        const change = Array.from(after, (v, p) => (v - before[p]!) * way)
        expect(change.reduce((a, b) => Math.min(a, b))).toBeGreaterThan(-20) // the JPEG's own noise
        return change.reduce((a, b) => Math.max(a, b))
      }
      const [faint, usual] = [await most(30), await most(70)]
      expect(faint).toBeGreaterThan(20)
      expect(usual).toBeGreaterThan(faint + 20)
    }
  })

  it('goes by the picture close round each letter: dark on its light parts, light on its dark ones', async () => {
    // Dark to the left of the text's middle, light to the right of it.
    const edge = W - 100
    const dark = await sharp({ create: { width: edge, height: H, channels: 3, background: '#202020' } }).png().toBuffer()
    const source = await sharp(await plain(225)).composite([{ input: dark, left: 0, top: 0 }]).png().toBuffer()
    for (const target of ['view', 'panel'] as const) {
      const [before, after] = [await pixels(source, FILL, target), await pixels(source, { ...FILL, caption: { text: '© 2026 Jane Doe' } }, target)]
      const most = { dark: 0, light: 0 }
      after.forEach((v, p) => {
        const x = p % W
        if (x < edge - 12) most.dark = Math.max(most.dark, v - before[p]!)
        if (x > edge + 12) most.light = Math.max(most.light, before[p]! - v)
      })
      expect(most.dark).toBeGreaterThan(80)
      expect(most.light).toBeGreaterThan(80)
    }
  })

  it('is on the picture, not on the mat round it', async () => {
    const box = (await drawn(await plain(200), { text: 'Lofoten' }, matIn('white', 20)))!
    const margin = 20 / 0.272
    expect(H - 1 - box.bottom).toBeGreaterThan(margin)
  })

  it('is taken as it is typed: markup is text', async () => {
    const source = await plain(200)
    const marked = (await drawn(source, { text: '<b>A & B</b>' }))!
    const bare = (await drawn(source, { text: 'A & B' }))!
    expect(marked.right - marked.left).toBeGreaterThan(bare.right - bare.left)
  })

  it('wraps a long text inside the picture, and leaves out what does not fit', async () => {
    const box = (await drawn(await plain(200), { text: 'W'.repeat(200), size: 30 }))!
    expect(box.left).toBeGreaterThan(0)
    expect(box.top).toBeGreaterThan(0)
    expect(box.right).toBeLessThan(W - 1)
    expect(box.bottom).toBeLessThan(H - 1)
  })

  it('draws nothing without a visible text', async () => {
    const source = await plain(200)
    for (const text of ['', '  ', '\u200b\u0000', '\u2800']) expect(await drawn(source, { text })).toBeNull()
  })
})
