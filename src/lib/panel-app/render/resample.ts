import sharp from 'sharp'
import { u8ToLinear } from './colour.js'
import type { Image } from './pipeline.js'

/*
 * The picture brought to its size on the screen as Frame does
 * (imaging/layout.py crop_box, resize_linear): the part shown cut out, then
 * resampled in linear light, in floating point, with Pillow's Lanczos. Not
 * with sharp's gamma(): it works in 8 bits there and turns every tone darker
 * than about 8 of 255 into black.
 */

/** A picture as decoded: upright by its EXIF orientation, on white where transparent, sRGB bytes. */
export interface Decoded {
  width: number
  height: number
  data: Buffer
}

export async function decode(source: Uint8Array): Promise<Decoded> {
  const { data, info } = await sharp(source)
    .rotate()
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data }
}

/**
 * The picture at `width` x `height`, in linear light: centred, the largest
 * part of it in that shape (Frame's crop_box with the default crop; all of it
 * when it already has the shape).
 */
export function scaled(picture: Decoded, width: number, height: number): Image {
  const aspect = width / height
  const [bw, bh] = picture.width / picture.height > aspect ? [picture.height * aspect, picture.height] : [picture.width, picture.width / aspect]
  const x0 = Math.round((picture.width - bw) / 2)
  const y0 = Math.round((picture.height - bh) / 2)
  const x1 = Math.round((picture.width + bw) / 2)
  const y1 = Math.round((picture.height + bh) / 2)
  const cw = x1 - x0
  const ch = y1 - y0
  const part = new Uint8Array(cw * ch * 3)
  for (let y = 0; y < ch; y++) part.set(picture.data.subarray(((y0 + y) * picture.width + x0) * 3, ((y0 + y) * picture.width + x1) * 3), y * cw * 3)
  const linear = u8ToLinear(part)
  if (cw === width && ch === height) return { width, height, data: linear }
  const data = resizeLanczos(linear, cw, ch, width, height)
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, Math.max(0, data[i]!))
  return { width, height, data }
}

/** Lanczos-3, as Pillow has it. */
function lanczos(x: number): number {
  if (x === 0) return 1
  if (x <= -3 || x >= 3) return 0
  const px = Math.PI * x
  return ((Math.sin(px) / px) * Math.sin(px / 3)) / (px / 3)
}

/** Pillow's precompute_coeffs: for each output pixel, the first input pixel and the normalised weights. */
function coefficients(inSize: number, outSize: number): { first: Int32Array; count: Int32Array; weights: Float64Array; span: number } {
  const scale = inSize / outSize
  const filterScale = Math.max(scale, 1)
  const support = 3 * filterScale
  const span = Math.ceil(support) * 2 + 1
  const first = new Int32Array(outSize)
  const count = new Int32Array(outSize)
  const weights = new Float64Array(outSize * span)
  for (let o = 0; o < outSize; o++) {
    const centre = (o + 0.5) * scale
    const min = Math.max(Math.trunc(centre - support + 0.5), 0)
    const n = Math.min(Math.trunc(centre + support + 0.5), inSize) - min
    let total = 0
    for (let i = 0; i < n; i++) {
      const w = lanczos((i + min - centre + 0.5) / filterScale)
      weights[o * span + i] = w
      total += w
    }
    if (total !== 0) for (let i = 0; i < n; i++) weights[o * span + i]! /= total
    first[o] = min
    count[o] = n
  }
  return { first, count, weights, span }
}

/** Resizes linear RGB (3 floats a pixel): across, then down, as Pillow does. */
export function resizeLanczos(data: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const across = coefficients(sw, dw)
  const tmp = new Float32Array(dw * sh * 3)
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 3
    for (let x = 0; x < dw; x++) {
      let r = 0
      let g = 0
      let b = 0
      const from = across.first[x]!
      for (let i = 0; i < across.count[x]!; i++) {
        const w = across.weights[x * across.span + i]!
        const at = row + (from + i) * 3
        r += data[at]! * w
        g += data[at + 1]! * w
        b += data[at + 2]! * w
      }
      const to = (y * dw + x) * 3
      tmp[to] = r
      tmp[to + 1] = g
      tmp[to + 2] = b
    }
  }
  const down = coefficients(sh, dh)
  const out = new Float32Array(dw * dh * 3)
  for (let y = 0; y < dh; y++) {
    const from = down.first[y]!
    for (let x = 0; x < dw; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let i = 0; i < down.count[y]!; i++) {
        const w = down.weights[y * down.span + i]!
        const at = ((from + i) * dw + x) * 3
        r += tmp[at]! * w
        g += tmp[at + 1]! * w
        b += tmp[at + 2]! * w
      }
      const to = (y * dw + x) * 3
      out[to] = r
      out[to + 1] = g
      out[to + 2] = b
    }
  }
  return out
}
