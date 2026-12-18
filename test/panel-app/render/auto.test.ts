import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { renderWith } from '../../helpers/render.js'
import { FILL, matIn, picture } from '../../helpers/panel-app.js'
import { decode } from '../../../src/lib/panel-app/render/resample.js'
import { autoLayout, decodedSize, fillCropShare } from '../../../src/lib/panel-app/render/tasks/auto.js'

describe('the auto layout', () => {
  it('keeps the share of the picture its fill crop shows', () => {
    // A 3:2 picture on a 16:9 screen: the crop cuts the height, keeping 1.5/1.78 of it.
    expect(fillCropShare({ width: 300, height: 200 }, { width: 2560, height: 1440 })).toBeCloseTo(0.84375)
    // The same shape as the screen: nothing is cut.
    expect(fillCropShare({ width: 16, height: 9 }, { width: 2560, height: 1440 })).toBe(1)
    // A portrait picture on the wide screen: only its width survives.
    expect(fillCropShare({ width: 200, height: 300 }, { width: 640, height: 360 })).toBeCloseTo(0.375)
  })

  it('fills when the crop keeps enough, mats otherwise', () => {
    const wide = { width: 640, height: 360 }
    // 16:9: the crop keeps all of it.
    expect(autoLayout({ width: 16, height: 9 }, wide, { marginMm: 20, cropShare: 85, matShare: 20 })).toBe('fill')
    // 3:2 on 16:9: the crop keeps 84.4%, below 85% — and the mat window is 29% of the screen, so mat.
    expect(autoLayout({ width: 300, height: 200 }, wide, { marginMm: 20, cropShare: 85, matShare: 20 })).toBe('mat')
    // The same picture, a lower share asked of the crop: fill.
    expect(autoLayout({ width: 300, height: 200 }, wide, { marginMm: 20, cropShare: 80, matShare: 20 })).toBe('fill')
    // On the tall screen, the mat window is only 13% of it — too small for a board.
    expect(autoLayout({ width: 300, height: 200 }, { width: 360, height: 640 }, { marginMm: 20, cropShare: 85, matShare: 20 })).toBe('fill')
    // …and asking for less of the screen: mat.
    expect(autoLayout({ width: 300, height: 200 }, { width: 360, height: 640 }, { marginMm: 20, cropShare: 85, matShare: 10 })).toBe('mat')
  })

  it('reads the size the picture is drawn at, EXIF turn and all', async () => {
    const plain = await sharp({ create: { width: 100, height: 50, channels: 3, background: 'red' } }).jpeg().toBuffer()
    expect(await decodedSize(plain)).toEqual({ width: 100, height: 50 })
    // Turned on its side by its own EXIF: drawn as 50 x 100, as decode draws it.
    const turned = await sharp(plain).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect(await decodedSize(turned)).toEqual({ width: 50, height: 100 })
    const drawn = await decode(turned)
    expect({ width: drawn.width, height: drawn.height }).toEqual({ width: 50, height: 100 })
  })
})

describe('auto, rendered', () => {
  it('gives the tall screen a fill: the mat window would be too small', async () => {
    const photo = await picture(300, 200)
    expect(await renderWith(photo, { layout: { type: 'auto' } }, 360, 640)).toEqual(await renderWith(photo, FILL, 360, 640))
  }, 30_000)

  it('mats the wide screen: the crop keeps 84%, below 85%', async () => {
    const photo = await picture(300, 200)
    expect(await renderWith(photo, { layout: { type: 'auto' } }, 640, 360)).toEqual(await renderWith(photo, matIn('self'), 640, 360))
  }, 30_000)
})