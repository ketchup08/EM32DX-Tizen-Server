import { z } from '@hono/zod-openapi'

/*
 * What the app reports (POST /p/<panel id>/panel/report, app.js `report`):
 * JSON with `event`, sent as text/plain from the file:// page, plus
 * `build`, `code` and `at` on every one.
 *
 * Every report goes into the panel's log. Some change what the server knows
 * (KnownReport); the others are for the log only (LogEvent).
 *
 * Parsing is lenient: a report is never refused (the app does not send it
 * again), and an older or newer app may send other shapes. A known event
 * in a shape not understood is logged with `problem` and changes nothing.
 */

/** The most of a report body read. */
export const REPORT_BYTES = 64 * 1024

/** The most of a report kept in the log: probes are long (the panel's APIs, written down once per firmware). */
export function logChars(event: string): number {
  return event === 'probe' ? 12_000 : 2_000
}

/** Before it sleeps: the alarms it set, and whether Tizen's alarm starts the app at the wake. Every field is a hint: never refused. */
const Sleep = z.object({
  event: z.literal('sleep'),
  /** Alarms that start the app (Tizen's alarm); with `set` non-empty the app starts itself at its wake. */
  launch: z
    .object({ ok: z.boolean().optional(), set: z.array(z.unknown()).optional() })
    .optional()
    .catch(undefined),
  /** The alarm (ms, by the panel's clock) Samsung's daily screen refresh was moved to: the supervisor tells a wake for it from an alarm's. */
  refreshFor: z.number().optional().catch(undefined),
})

/** It is about to reboot (to install a new package). */
const Reboot = z.object({ event: z.literal('reboot') })

const title = z.string().optional().catch(undefined)

/** How far the download of the picture `file_id` is, in bytes; `total` null when it is not known. */
const Progress = z.object({
  event: z.literal('progress'),
  file_id: z.string().min(1),
  loaded: z.number(),
  total: z.number().positive().nullable().catch(null),
})

/** The picture `file_id` is on the page; the e-paper refreshes now. */
const Shown = z.object({ event: z.literal('shown'), file_id: z.string().min(1), title })

/** The e-paper has finished that refresh (DISPLAY_MS after "shown", limits.ts). */
const Displayed = z.object({ event: z.literal('displayed'), file_id: z.string().min(1), title })

/** It set its clock: how far off it was before (`before_s`, the gain since it was last set) and after. */
const Clock = z.object({
  event: z.literal('clock'),
  ok: z.boolean().optional(),
  before_s: z.number(),
  after_s: z.number().optional(),
})

/** A key reached the page: the frame's "next" button is ArrowRight (isNextKey), the others are only logged. */
const Key = z.object({
  event: z.literal('key'),
  type: z.string().optional().catch(undefined),
  key: z.string().optional().catch(undefined),
  key_code: z.number().optional().catch(undefined),
})

const KnownSchema = z.discriminatedUnion('event', [Sleep, Reboot, Progress, Shown, Displayed, Clock, Key])
export type KnownReport = z.output<typeof KnownSchema>
export type KnownEvent = KnownReport['event']
export type ReportOf<E extends KnownEvent> = Extract<KnownReport, { event: E }>
/** The events that are only logged. */
export type LogEvent = 'alarm' | 'auto-sleep' | 'battery' | 'error' | 'launch' | 'parked' | 'probe' | 'standby' | 'visibility' | 'wifi'
const KNOWN_EVENTS: readonly string[] = KnownSchema.options.map((o) => o.shape.event.value)

/** The "next" button was pressed, as the app tells it (keys.ts): it asks again right after this report. */
export function isNextKey({ type, key, key_code: code }: ReportOf<'key'>): boolean {
  return type === 'keydown' && (key === 'ArrowRight' || code === 39)
}

export interface Report {
  /** "" when the body had none. */
  event: string
  /** The body without `event`, as logged. */
  data: Record<string, unknown>
  /** What the server acts on; null for a log-only event or one not understood. */
  known: KnownReport | null
  /** Why a known event was not understood. */
  problem: string | null
}

/** A report from its parsed body. */
export function toReport(body: Record<string, unknown>): Report {
  const { event: raw, ...data } = body
  const event = typeof raw === 'string' ? raw : ''
  if (!KNOWN_EVENTS.includes(event)) return { event, data, known: null, problem: null }
  const parsed = KnownSchema.safeParse(body)
  if (parsed.success) return { event, data, known: parsed.data, problem: null }
  const problem = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')
  return { event, data, known: null, problem }
}

/** A report from the request's text: not JSON, or not an object, is logged as `body`. */
export function parseReport(text: string): Report {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return toReport({ body: text })
  }
  return toReport(body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : { body })
}
