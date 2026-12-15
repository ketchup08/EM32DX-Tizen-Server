import { type Cron, nextRun, parseCron, prevRun } from './cron.js'
import { DEFAULT_PRESENTATION, type Presentation, presentationOf } from './presentation.js'

/*
 * A panel's scheduler: how it sleeps, and the entries that wake it.
 *
 * `standby` is how the panel sleeps between wakes: "deep" with the Wi-Fi off
 * (the least battery; nothing reaches it until its alarm or its button), or
 * "wifi" with network standby on (a new picture wakes it at once, over
 * Wake-on-LAN).
 *
 * Entries, each with its own `id`:
 * - `image`: at the times its cron expression names (in the server's time
 *   zone) the picture changes, to the entry's own picture (`image`, its file
 *   id), which it must have.
 * - `url`: like an image entry, but its picture is downloaded from `url`
 *   anew each time the entry comes (at the panel's first question for it),
 *   so it can be a different one every time. Until the first download it
 *   shows nothing; a download that fails keeps the picture of the one before.
 * - `wake`: at its times the panel only wakes, to take a new scheduler or
 *   picture.
 * - `now`: no time; a picture to show from the panel's next wake (`takenAt`,
 *   set in the copy the panel follows) until the next image entry after it;
 *   then the entry is gone. At most one; set anew (`setAt`) when its picture
 *   changes.
 *
 * The panel shows the now entry's picture while there is one, else the
 * picture of the latest image or url entry that has come, as the entry's
 * presentation says (fill the screen, or in a passe-partout).
 */

export const STANDBY = ['deep', 'wifi'] as const
export const ENTRY_TYPES = ['image', 'url', 'wake', 'now'] as const
/** The entries that come at times (cron). */
export const TIMED_TYPES = ['image', 'url', 'wake'] as const satisfies readonly EntryType[]
/** The timed entries that change the picture. */
export const PICTURE_TYPES = ['image', 'url'] as const satisfies readonly EntryType[]
export const MAX_ENTRIES = 24
/** The panel's alarm reaches a week ahead at most (604800 s). */
export const MAX_AHEAD_MS = 7 * 86_400_000 - 3_600_000

export type Standby = (typeof STANDBY)[number]
export type EntryType = (typeof ENTRY_TYPES)[number]

/** An entry, and how its picture is shown (`presentationType` and its `presentationConfig`). */
export type SchedulerEntry = EntryFields & Presentation

interface EntryFields {
  /** The entry's own, while it is stored (0 in a scheduler not stored yet). */
  id: number
  type: EntryType
  /** When an image, url or wake entry comes; null for a now entry. */
  cron: string | null
  /** The picture of an image or now entry (its file id); null for the others. */
  image: string | null
  /** Where a url entry downloads its picture from; null for the others. */
  url: string | null
  /** When a now entry was set; null for the others. */
  setAt: string | null
  /** When the panel took a now entry (in the copy the panel follows; null in the configured scheduler). */
  takenAt: string | null
}

export interface Scheduler {
  standby: Standby
  entries: SchedulerEntry[]
}

/** A new panel: deep sleep, waking every morning at 07:00 (a picture entry needs a picture). */
export function defaultScheduler(): Scheduler {
  return { standby: 'deep', entries: [{ id: 0, type: 'wake', cron: '0 7 * * *', image: null, url: null, ...DEFAULT_PRESENTATION, setAt: null, takenAt: null }] }
}

/** An entry as stored: an older copy may lack fields, its presentation may be loose. */
type StoredEntry = Omit<EntryFields, 'url'> & { url?: string | null } & { presentationType?: string | null; presentationConfig?: unknown }

/** A scheduler as stored, filled in where an older copy lacks a field. */
export function normalizeScheduler(s: { standby: Standby; entries: StoredEntry[] }): Scheduler {
  return {
    standby: s.standby,
    entries: s.entries.map((e) => ({
      id: e.id ?? 0,
      type: e.type,
      cron: e.cron ?? null,
      image: e.image ?? null,
      url: e.url ?? null,
      ...presentationOf(e),
      setAt: e.setAt ?? null,
      takenAt: e.takenAt ?? null,
    })),
  }
}

/** An entry's columns in scheduler_entries (all but its id, panel and position). */
export function entryColumns(e: SchedulerEntry) {
  return { type: e.type, cron: e.cron, image: e.image, url: e.url, presentationType: e.presentationType, presentationConfig: e.presentationConfig, setAt: e.setAt }
}

/** The scheduler's now entry, if it has one. */
export function nowEntry(scheduler: Scheduler): SchedulerEntry | null {
  return scheduler.entries.find((e) => e.type === 'now') ?? null
}

export interface Occurrence {
  /** When it comes, ms since 1970. */
  at: number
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
export function nextOccurrence(scheduler: Scheduler, after: number, until: number, types: readonly EntryType[] = TIMED_TYPES): Occurrence | null {
  let next: Occurrence | null = null
  for (const entry of scheduler.entries) {
    if (!types.includes(entry.type) || !entry.cron) continue
    const at = nextRun(cron(entry.cron), after, next ? next.at : until)
    if (at !== null && (!next || at < next.at)) next = { at, entry }
  }
  return next
}

/** The latest entry due at or before `atOrBefore` (of these types), no earlier than `since`. */
export function lastOccurrence(scheduler: Scheduler, atOrBefore: number, since: number, types: readonly EntryType[] = TIMED_TYPES): Occurrence | null {
  let last: Occurrence | null = null
  for (const entry of scheduler.entries) {
    if (!types.includes(entry.type) || !entry.cron) continue
    const at = prevRun(cron(entry.cron), atOrBefore, last ? last.at : since)
    if (at !== null && (!last || at > last.at)) last = { at, entry }
  }
  return last
}

/** Whether two schedulers are the same (the panel follows the one it was last given); when the panel took a now entry does not count. */
export function sameScheduler(a: Scheduler | null, b: Scheduler | null): boolean {
  const plain = (s: Scheduler | null) => s && normalizeScheduler({ ...s, entries: s.entries.map((e) => ({ ...e, takenAt: null })) })
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b))
}
