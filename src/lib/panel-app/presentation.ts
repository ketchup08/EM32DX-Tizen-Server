/*
 * How a picture is shown on the screen: a type, and that type's settings
 * (`presentationConfig`, stored as JSON, so a new type brings its own).
 * Frame's two ways (imaging/layout.py):
 * - `fill`: it covers the whole screen; what does not fit is cut off, evenly
 *   on both sides. No settings.
 * - `mat`: all of it, in a window cut into a passe-partout: a board of
 *   `colour`, at least `margin` millimetres wide all round (the window keeps
 *   the picture's shape, so the board is wider on two sides).
 *
 * No Node imports: the web UI's types come from here too.
 */

export const PRESENTATION_TYPES = ['fill', 'mat'] as const
export type PresentationType = (typeof PRESENTATION_TYPES)[number]

export const MAT_COLOURS = ['white', 'cream', 'grey', 'black'] as const
export type MatColour = (typeof MAT_COLOURS)[number]

/** The passe-partout's width, in millimetres on the panel (Frame: 5 % of the short side, about 20 mm). */
export const MARGIN_MM = { min: 0, max: 100, default: 20 } as const

export type FillConfig = Record<string, never>
// Type aliases, not interfaces: a config is also a plain JSON object (Record<string, unknown>).
export type MatConfig = {
  colour: MatColour
  margin: number
}

/** Each type's settings. */
export interface PresentationConfigs {
  fill: FillConfig
  mat: MatConfig
}

export type Presentation = {
  [T in PresentationType]: { presentationType: T; presentationConfig: PresentationConfigs[T] }
}[PresentationType]

/** Each type's settings when none are given. */
export const DEFAULT_CONFIGS: PresentationConfigs = { fill: {}, mat: { colour: 'white', margin: MARGIN_MM.default } }

export const DEFAULT_PRESENTATION: Presentation = { presentationType: 'mat', presentationConfig: DEFAULT_CONFIGS.mat }
export const FILL: Presentation = { presentationType: 'fill', presentationConfig: DEFAULT_CONFIGS.fill }

/** What changes the picture, as a name: "fill" or "mat-white-20". */
export function presentationKey(p: Presentation): string {
  if (p.presentationType === 'fill') return 'fill'
  return `mat-${p.presentationConfig.colour}-${Math.round(p.presentationConfig.margin * 10) / 10}`
}

/** A presentation from its key; null when it is not one. */
export function parsePresentationKey(key: string): Presentation | null {
  if (key === 'fill') return FILL
  const m = /^mat-([a-z]+)-(\d+(?:\.\d)?)$/.exec(key)
  if (!m || !(MAT_COLOURS as readonly string[]).includes(m[1]!)) return null
  const margin = Number(m[2])
  if (margin < MARGIN_MM.min || margin > MARGIN_MM.max) return null
  return { presentationType: 'mat', presentationConfig: { colour: m[1] as MatColour, margin } }
}

/**
 * A whole presentation from what is given (older stored copies lack it, a
 * config may lack settings): an unknown type is the default one, missing or
 * impossible settings are the type's defaults, unknown ones are dropped.
 */
export function presentationOf(p: { presentationType?: string | null; presentationConfig?: unknown } | null | undefined): Presentation {
  const given = (p?.presentationConfig && typeof p.presentationConfig === 'object' ? p.presentationConfig : {}) as Record<string, unknown>
  switch (p?.presentationType ?? DEFAULT_PRESENTATION.presentationType) {
    case 'fill':
      return FILL
    case 'mat': {
      const colour = (MAT_COLOURS as readonly unknown[]).includes(given.colour) ? (given.colour as MatColour) : DEFAULT_CONFIGS.mat.colour
      const m = given.margin
      const margin = typeof m === 'number' && m >= MARGIN_MM.min && m <= MARGIN_MM.max ? m : DEFAULT_CONFIGS.mat.margin
      return { presentationType: 'mat', presentationConfig: { colour, margin } }
    }
    default:
      return DEFAULT_PRESENTATION
  }
}
