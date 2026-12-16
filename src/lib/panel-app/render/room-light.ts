/*
 * Room light (Frame's E22): how strongly a picture's dark tones are lifted
 * for the light at the panel (render/tasks/lift.ts does the lifting).
 *
 * No Node imports: the web UI shows the lift a value gives.
 */

/**
 * The lift chosen by eye on the EM32DX at 5, 28 and 77 lux (2.0, 1.0, 0.75)
 * follows LIFT_SCALE times lux to the power -LIFT_POWER; above the brightest
 * measured, LIFT_MEASURED, it fades out to none at LIFT_GONE lux (a bright
 * room), and it is never more than LIFT_MOST, the strongest tried.
 */
const LIFT_SCALE = 3.52
const LIFT_POWER = 0.363
const LIFT_MEASURED = 77
export const LIFT_GONE = 500
export const LIFT_MOST = 2.5

/** The shadow lift for a room lit with `lux` at the panel; null (not said): none. */
export function liftForLux(lux: number | null | undefined): number {
  if (lux === null || lux === undefined || lux >= LIFT_GONE) return 0
  let lift = Math.min(LIFT_MOST, LIFT_SCALE * Math.max(lux, 0.1) ** -LIFT_POWER)
  if (lux > LIFT_MEASURED) lift *= Math.log(LIFT_GONE / lux) / Math.log(LIFT_GONE / LIFT_MEASURED)
  return Math.round(lift * 1000) / 1000
}
