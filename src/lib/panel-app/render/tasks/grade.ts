import { clamp01, oklab, oklabToLinear, type Rgb, smoothstep } from '../colour.js'
import { z } from 'zod'
import { option, type RenderOption } from '../options.js'
import { task } from '../pipeline.js'

/** Frame's ToneSettings (imaging/tone.py), the fields its panel passthrough uses. */
export interface Tone {
  gamma: number
  shadows: number
  highlights: number
  contrast: number
  saturation: number
  /** Source lightness that becomes paper white. */
  whitePoint: number
  /** Chroma factor in the light parts: <1 keeps the panel from dotting them blue and green. */
  highlightChroma: number
  /** OKLab a and b shifts on greys: against the panel's lean to green. */
  tint: number
  temperature: number
}

/** Light parts (for highlightChroma): a ramp in OKLab L. */
const HIGHLIGHT_RAMP = [0.55, 0.9] as const
/** Greys get the full tint, fading out by this chroma. */
const NEUTRAL_CHROMA = 0.06

const bump = (x: number, peak: number) => (peak < 0.5 ? (27 / 4) * x * (1 - x) ** 2 : (27 / 4) * x ** 2 * (1 - x))
const sCurve = (x: number, k: number) => (x < 0.5 ? 0.5 * (2 * x) ** k : 1 - 0.5 * (2 * (1 - x)) ** k)

export function toneCurve(lightness: number, s: Tone): number {
  let x = clamp01(lightness)
  if (s.gamma !== 1) x = x ** (1 / s.gamma)
  if (s.shadows) x += 0.25 * s.shadows * bump(x, 1 / 3)
  if (s.highlights) x -= 0.25 * s.highlights * bump(x, 2 / 3)
  x = clamp01(x)
  return s.contrast !== 1 ? sCurve(x, s.contrast) : x
}

/** The tone curve of a room's lift k (Frame's lift_curve): shadows 0.6 k (at most 1), gamma 1 + 0.3 k. */
function liftTone(k: number): Tone {
  return { ...NEUTRAL, shadows: Math.min(1, 0.6 * k), gamma: 1 + 0.3 * k }
}
const NEUTRAL: Tone = { gamma: 1, shadows: 0, highlights: 0, contrast: 1, saturation: 1, whitePoint: 1, highlightChroma: 1, tint: 0, temperature: 0 }

/** A tone setting, for the panel and the entry; `contrast` and `saturation` behind "Advanced", the rest over the API. */
const tone = (label: string, min: number, max: number, value: number, description?: string, ui: 'advanced' | 'api' = 'api'): RenderOption<z.ZodNumber> =>
  option({ label, description, schema: z.number().min(min).max(max), default: value, levels: ['panel', 'entry'], ui })

/**
 * Grades the picture for the panel (Frame's grade_for_panel): adjusts it,
 * and leaves range, gamut and dithering to the panel. The room's lift (the
 * lift task) goes first, each pixel taking its share.
 *
 * The defaults are Frame's "photo" preset (imaging/pipeline.py): the panel's own mapping
 * turns light, slightly coloured areas into blue and green dots and its greys
 * lean green, so light parts go to paper white and are muted, and greys are
 * nudged towards magenta and a little cooler; a touch more contrast and colour.
 */
export const grade = task({
  name: 'grade',
  targets: ['panel'],
  options: {
    gamma: tone('Gamma', 0.2, 5, 1),
    shadows: tone('Shadows', -1, 1, 0),
    highlights: tone('Highlights', -1, 1, 0),
    contrast: tone('Contrast', 0.5, 2, 1.05, undefined, 'advanced'),
    saturation: tone('Saturation', 0, 2, 1.05, undefined, 'advanced'),
    whitePoint: tone('White point', 0.5, 1, 0.93, 'Source lightness that becomes paper white'),
    highlightChroma: tone('Colour in light parts', 0, 1, 0.55, 'Below 1 keeps the panel from dotting them blue and green'),
    tint: tone('Tint on greys', -0.1, 0.1, 0.006, "OKLab a shift: against the panel's lean to green"),
    temperature: tone('Temperature on greys', -0.1, 0.1, -0.003, 'OKLab b shift'),
  },
  apply: (render, values) => {
    gradeForPanel(render.picture.data, values, render.lift)
    // The self board is the picture itself: graded as it is (without the room's lift, which is the picture's own), so the two match.
    if (render.mat?.colour === 'self' && render.surround) gradeForPanel(render.surround.data, values)
  },
})

export function gradeForPanel(data: Float32Array, s: Tone, lift: { amount: number; weight: Float32Array } | null = null): void {
  const lab: Rgb = [0, 0, 0]
  const rgb: Rgb = [0, 0, 0]
  const lifted = lift && lift.amount > 0 ? liftTone(lift.amount) : null
  for (let i = 0; i < data.length; i += 3) {
    oklab(data[i]!, data[i + 1]!, data[i + 2]!, lab)
    let lightness = clamp01(lab[0])
    if (lifted) lightness += (toneCurve(lightness, lifted) - lightness) * lift!.weight[i / 3]!
    const light = toneCurve(clamp01(lightness / s.whitePoint), s)
    let a = lab[1] * s.saturation
    let b = lab[2] * s.saturation
    if (s.highlightChroma !== 1) {
      const factor = 1 + (s.highlightChroma - 1) * smoothstep(HIGHLIGHT_RAMP[0], HIGHLIGHT_RAMP[1], light)
      a *= factor
      b *= factor
    }
    if (s.tint || s.temperature) {
      const weight = clamp01(1 - Math.hypot(a, b) / NEUTRAL_CHROMA)
      a += s.tint * weight
      b += s.temperature * weight
    }
    oklabToLinear(light, a, b, rgb)
    data[i] = clamp01(rgb[0])
    data[i + 1] = clamp01(rgb[1])
    data[i + 2] = clamp01(rgb[2])
  }
}
