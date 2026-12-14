/** The screen's rotation, clockwise in degrees: 0 and 180 landscape, 90 and 270 portrait. */
export const ROTATIONS = [0, 90, 180, 270] as const
export type Rotation = (typeof ROTATIONS)[number]

/**
 * What the EM32DX can be set to over MDC: landscape, and portrait at 270°.
 * It refuses 90° and 180°, and its own menu has no upside-down options either
 * (checked on an EM32DX, 2026-12-14).
 */
export const SETTABLE_ROTATIONS = [0, 270] as const satisfies readonly Rotation[]
export type SettableRotation = (typeof SETTABLE_ROTATIONS)[number]
