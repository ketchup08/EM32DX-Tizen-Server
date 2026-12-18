/*
 * The passe-partout's boards and width (render/tasks/mat.ts): what the mat's
 * options may be. No Node imports: the web UI uses these too.
 */

export const MAT_COLOURS = ['white', 'cream', 'grey', 'black', 'self'] as const
export type MatColour = (typeof MAT_COLOURS)[number]
export const COLOUR_LABELS: Record<MatColour, string> = { white: 'White', cream: 'Cream', grey: 'Grey', black: 'Black', self: 'The picture itself' }

/** The passe-partout's width, in millimetres on the panel (Frame: 5 % of the short side, about 20 mm). */
export const MARGIN_MM = { min: 0, max: 100, default: 20 } as const
