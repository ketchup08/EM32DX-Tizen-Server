import { clamp01, oklab, oklabToLinear, type Rgb } from '../colour.js'
import type { Image, Task } from '../pipeline.js'

/** Frame's "photo" sharpening (imaging/pipeline.py PRESETS). */
export const PHOTO_SHARPEN = 0.6
const SIGMA = 1.2

/**
 * Sharpens the picture (Frame's imaging/filters.py sharpen): an unsharp mask
 * on OKLab lightness only, so colours do not fringe. The panel's dithering
 * scatters fine detail; sharpened beforehand, edges and texture stay readable.
 */
export const sharpen =
  (amount = PHOTO_SHARPEN): Task =>
  (render) =>
    unsharp(render.picture, amount)

export function unsharp({ width, height, data }: Image, amount: number, sigma = SIGMA): void {
  if (amount <= 0) return
  const n = width * height
  const L = new Float32Array(n)
  const A = new Float32Array(n)
  const B = new Float32Array(n)
  const lab: Rgb = [0, 0, 0]
  for (let p = 0; p < n; p++) {
    oklab(data[p * 3]!, data[p * 3 + 1]!, data[p * 3 + 2]!, lab)
    L[p] = lab[0]
    A[p] = lab[1]
    B[p] = lab[2]
  }
  const blurred = gaussianBlur(L, width, height, sigma)
  const rgb: Rgb = [0, 0, 0]
  for (let p = 0; p < n; p++) {
    oklabToLinear(clamp01(L[p]! + amount * (L[p]! - blurred[p]!)), A[p]!, B[p]!, rgb)
    data[p * 3] = clamp01(rgb[0])
    data[p * 3 + 1] = clamp01(rgb[1])
    data[p * 3 + 2] = clamp01(rgb[2])
  }
}

/** Separable Gaussian blur with edge padding (Frame's gaussian_blur). */
export function gaussianBlur(channel: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.floor(3 * sigma + 0.5))
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma ** 2)))
  const sum = kernel.reduce((s, k) => s + k, 0)
  const k = kernel.map((v) => v / sum)
  const tmp = new Float32Array(channel.length)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      let acc = 0
      for (let i = -radius; i <= radius; i++) acc += k[i + radius]! * channel[row + Math.min(width - 1, Math.max(0, x + i))]!
      tmp[row + x] = acc
    }
  }
  const out = new Float32Array(channel.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0
      for (let i = -radius; i <= radius; i++) acc += k[i + radius]! * tmp[Math.min(height - 1, Math.max(0, y + i)) * width + x]!
      out[y * width + x] = acc
    }
  }
  return out
}
