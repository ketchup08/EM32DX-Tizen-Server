/*
 * Colour spaces the render tasks work in (Frame's imaging/color.py): pixels
 * are linear-light sRGB, 3 floats a pixel; OKLab where they are compared or
 * graded as the eye sees them.
 */

export type Rgb = [number, number, number]

/**
 * sRGB bytes in linear light, as Frame's table has them (color._U8_LINEAR):
 * worked out by numpy in 32-bit floats, rounded at every step. Exact to the
 * bit, as the mat's dither follows them (a board a bit off sends it another way).
 */
const LINEAR_U8 = Float32Array.from({ length: 256 }, (_, i) => {
  const f = Math.fround
  const x = f(i / 255)
  if (x <= f(0.04045)) return f(x / f(12.92))
  return f(f(f(x + f(0.055)) / f(1.055)) ** f(2.4))
})

export function u8ToLinear(data: Uint8Array): Float32Array {
  const out = new Float32Array(data.length)
  for (let i = 0; i < data.length; i++) out[i] = LINEAR_U8[data[i]!]!
  return out
}

export function linearToU8(l: number): number {
  const x = Math.min(1, Math.max(0, l))
  const c = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
  return Math.round(c * 255)
}

/** An sRGB colour (0-255) in linear light. */
export const linearOf = (rgb: Rgb): Rgb => rgb.map((v) => LINEAR_U8[v]!) as Rgb

/** Linear sRGB to OKLab (Björn Ottosson), the matrices Frame uses. */
export function oklab(r: number, g: number, b: number, out: Rgb = [0, 0, 0]): Rgb {
  r = Math.max(r, 0)
  g = Math.max(g, 0)
  b = Math.max(b, 0)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return out
}

export function oklabToLinear(L: number, a: number, b: number, out: Rgb = [0, 0, 0]): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  return out
}

/** Part of the way from `colour` to `target`, evenly to the eye (cube-root lightness). */
export function toward(colour: Rgb, target: Rgb, amount: number): Rgb {
  // In 32-bit floats, step by step, as Frame's numpy (mat._toward): the mat's dither follows to the bit.
  const f = Math.fround
  const t = f(amount)
  return colour.map((c, i) => {
    const a = f(Math.cbrt(c))
    const b = f(Math.cbrt(target[i]!))
    const x = f(a + f(f(b - a) * t))
    return f(f(x * x) * x)
  }) as Rgb
}

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export function smoothstep(lo: number, hi: number, x: number): number {
  const t = clamp01((x - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}
