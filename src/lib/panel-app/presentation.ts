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

/** Whether two presentations show a picture the same. */
export function samePresentation(a: Presentation, b: Presentation): boolean {
  if (a.presentationType === 'fill' || b.presentationType === 'fill') return a.presentationType === b.presentationType
  return a.presentationConfig.colour === b.presentationConfig.colour && a.presentationConfig.margin === b.presentationConfig.margin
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
