import { type Cron, nextRun, parseCron, prevRun } from './cron.js'

/*
 * A panel's scheduler: how it sleeps, and the entries that wake it.
 *
 * `standby` is how the panel sleeps between wakes: "deep" with the Wi-Fi off
 * (the least battery; nothing reaches it until its alarm or its button), or
 * "wifi" with network standby on (a new picture wakes it at once, over
 * Wake-on-LAN).
 *
 * Each entry wakes the panel at the times its cron expression names (in the
 * server's time zone):
 * - `image`: the picture changes, to the entry's own picture (`image`, its
 *   file id), which it must have.
 * - `wake`: the panel only wakes, to take a new scheduler or picture.
 * The panel shows the picture of the latest image entry that has come, or
 * the picture uploaded by hand, whichever came last.
 * New types (say, `url`: fetch a picture before showing it) are new entries
 * of the same shape.
 */

export const STANDBY = ['deep', 'wifi'] as const
export const ENTRY_TYPES = ['image', 'wake'] as const
export const MAX_ENTRIES = 24

export type Standby = (typeof STANDBY)[number]
export type EntryType = (typeof ENTRY_TYPES)[number]

export interface SchedulerEntry {
  type: EntryType
  cron: string
  /** An image entry's own picture (its file id); null for none, and for other types. */
  image: string | null
}

export interface Scheduler {
  standby: Standby
  entries: SchedulerEntry[]
}

/** A new panel: deep sleep, waking every morning at 07:00 (a picture entry needs a picture). */
export function defaultScheduler(): Scheduler {
  return { standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *', image: null }] }
}

export interface Occurrence {
  at: Date
  entry: SchedulerEntry
}

const parsed = new Map<string, Cron>()

function cron(text: string): Cron {
  let c = parsed.get(text)
  if (!c) {
    c = parseCron(text)
    parsed.set(text, c)
  }
  return c
}

/** The first entry due strictly after `after` (of these types), no later than `until`. */
export function nextOccurrence(scheduler: Scheduler, after: Date, until: Date, types: readonly EntryType[] = ENTRY_TYPES): Occurrence | null {
  let next: Occurrence | null = null
  for (const entry of scheduler.entries) {
    if (!types.includes(entry.type)) continue
    const at = nextRun(cron(entry.cron), after, next ? next.at : until)
    if (at && (!next || at < next.at)) next = { at, entry }
  }
  return next
}

/** The latest entry due at or before `atOrBefore` (of these types), no earlier than `since`. */
export function lastOccurrence(scheduler: Scheduler, atOrBefore: Date, since: Date, types: readonly EntryType[] = ENTRY_TYPES): Occurrence | null {
  let last: Occurrence | null = null
  for (const entry of scheduler.entries) {
    if (!types.includes(entry.type)) continue
    const at = prevRun(cron(entry.cron), atOrBefore, last ? last.at : since)
    if (at && (!last || at > last.at)) last = { at, entry }
  }
  return last
}

/** Whether two schedulers are the same (the panel follows the one it was last given). */
export function sameScheduler(a: Scheduler | null, b: Scheduler | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
