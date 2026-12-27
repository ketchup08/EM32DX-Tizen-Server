import { z } from '@hono/zod-openapi'

/*
 * The app's question (GET /p/<panel id>/panel/next, app.js `ask`): why it
 * asks, and what it read of the panel. Every field but the reason is
 * optional; the reason defaults to `start`.
 */

/**
 * Why the app asks (app.js `ask(reason)`):
 * - `start`: the app just started (a boot, a launch, a reload of its code);
 * - `wake`: back from a sleep (a heartbeat gap), and its alarm was the boot reason;
 * - `resume`: back from a sleep, not by its alarm (a button, the supervisor's wake);
 * - `up`: still up well after it went to sleep (the sleep did not happen);
 * - `poll`: it stayed up and asks again (after `stay`, a key press, a settled refresh);
 * - `retry`: the last question failed, or the answer said `wait`;
 * - `late`: about to sleep, but the alarm is too close (a long download): ask instead.
 */
export const HELLO_REASONS = ['start', 'resume', 'wake', 'poll', 'retry', 'late', 'up'] as const
export type HelloReason = (typeof HELLO_REASONS)[number]

const flag = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional()
const int = z.coerce.number().int().optional()

/** The query string as the app sends it. An unknown reason (a newer app) counts as `start`, kept in `unknownReason` for the log. */
export const HelloSchema = z
  .object({
    reason: z.string().max(20).default('start'),
    build: z.string().max(40).optional(),
    code: z.string().max(40).optional(),
    screen: z.string().max(40).optional(),
    orientation: z.string().max(40).optional(),
    battery: int,
    charging: flag,
    shown: z.string().max(80).optional(),
    /** The panel's own name, sent with the question (the app loads it from the server; a rename keeps the old one resolvable). */
    name: z.string().max(80).optional(),
    now: int,
    gap: int,
  })
  .transform(({ reason, ...rest }): Hello => (isHelloReason(reason) ? { ...rest, reason } : { ...rest, reason: 'start', unknownReason: reason }))

/** What the app says when it asks. */
export type Hello = {
  reason: HelloReason
  /** The reason the app gave when it is not one of HELLO_REASONS (`reason` is then `start`). */
  unknownReason?: string
  /** The app package's version (config.xml). */
  build?: string
  /** The app.js it runs (CODE in app.js). */
  code?: string
  /** "2560x1440@1": the screen's size and pixel ratio. */
  screen?: string
  /** The screen's orientation as the panel's menu has it (systemcontrol.getOnScreenMenuOrientation). */
  orientation?: string
  /** Battery level in %. */
  battery?: number
  charging?: boolean
  /** file_id on the screen, "" for none. */
  shown?: string
  /** The panel's own name, as the app loaded it (a rename keeps the old one resolvable). */
  name?: string
  /** The panel's own clock, ms since 1970. */
  now?: number
  /** At a wake or resume: how long the panel was down before it, in seconds (the app's heartbeat gap). */
  gap?: number
}

/**
 * The question as the app writes it: every field, undefined for what it
 * cannot tell. A field missing or misspelled there does not compile.
 */
export type HelloQuery = { [K in Exclude<keyof Hello, 'unknownReason'>]-?: Hello[K] | undefined }

function isHelloReason(reason: string): reason is HelloReason {
  return (HELLO_REASONS as readonly string[]).includes(reason)
}

/**
 * Just started or woken: an entry due within the early window counts as
 * this wake's (its alarm rang a little early). Decides both which url
 * pictures are downloaded for the question and the answer itself.
 */
export function isFreshWake(reason: HelloReason): boolean {
  return reason === 'start' || reason === 'wake'
}

/** A down time in seconds, for the log: "45 s", "12 min", "7.5 h". */
export function formatGap(seconds: number): string {
  if (seconds < 120) return `${seconds} s`
  if (seconds < 2 * 3600) return `${Math.round(seconds / 60)} min`
  return `${Math.round(seconds / 360) / 10} h`
}
