import { canonical } from '../../canonical.js'
import { type Cron, nextRun, parseCron, prevRun } from './cron.js'
import { readEntryOptions, type RenderOptions } from '../render/index.js'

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
 * - `playlist`: at the times its cron expression names it shows one of the
 *   playlists (`playlist`, its id; nothing when null: its playlist was
 *   removed — playlist/model.ts), taking its next picture when it comes around — not
 *   on waking alone — so other entries show in between, and the playlist
 *   goes on where it left off. It has no picture of its own; its render
 *   options say how the playlist's pictures are shown.
 * - `wake`: at its times the panel only wakes, to take a new scheduler or
 *   picture.
 * - `now`: no time; a picture to show from the panel's next wake (`takenAt`,
 *   set in the copy the panel follows) until the next image entry after it;
 *   then the entry is gone. At most one; set anew (`setAt`) when its picture
 *   changes.
 *
 * The panel shows the now entry's picture while there is one, else the
 * picture of the latest image, url or playlist entry that has come (a
 * playlist entry's: the playlist's), as the entry's render options say
 * (render/: fill the screen, or in a passe-partout, …).
 */

export const STANDBY = ['deep', 'wifi'] as const
export const ENTRY_TYPES = ['image', 'url', 'playlist', 'wake', 'now'] as const
/** The entries that come at times (cron). */
export const TIMED_TYPES = ['image', 'url', 'playlist', 'wake'] as const satisfies readonly EntryType[]
/** The timed entries that change the picture: image and url entries theirs, playlist entries the playlist's. */
export const PICTURE_TYPES = ['image', 'url', 'playlist'] as const satisfies readonly EntryType[]
export const MAX_ENTRIES = 24
/** The panel's alarm reaches a week ahead at most (604800 s). */
export const MAX_AHEAD_MS = 7 * 86_400_000 - 3_600_000

export type Standby = (typeof STANDBY)[number]
export type EntryType = (typeof ENTRY_TYPES)[number]

/** An entry, and how its picture is shown. */
export interface SchedulerEntry {
  /** The entry's own, while it is stored (0 in a scheduler not stored yet). */
  id: number
  type: EntryType
  /** When an image, url, playlist or wake entry comes; null for a now entry. */
  cron: string | null
  /** The picture of an image or now entry (its file id); null for the others (a playlist entry shows the playlist's picture). */
  image: string | null
  /** Where a url entry downloads its picture from; null for the others. */
  url: string | null
  /** The playlist a playlist entry shows (its id); null for the others, and for a playlist entry whose playlist was removed (it shows nothing). */
  playlist: number | null
  /** When a now entry was set; null for the others. */
  setAt: string | null
  /** When the panel took a now entry (in the copy the panel follows; null in the configured scheduler). */
  takenAt: string | null
  /** How its picture is shown: render options of level `entry`, over the panel's and the defaults. */
  options: RenderOptions
}

export interface Scheduler {
  standby: Standby
  entries: SchedulerEntry[]
}

/** A new panel: deep sleep, waking every morning at 07:00 (a picture entry needs a picture). */
export function defaultScheduler(): Scheduler {
  return { standby: 'deep', entries: [{ id: 0, type: 'wake', cron: '0 7 * * *', image: null, url: null, playlist: null, setAt: null, takenAt: null, options: {} }] }
}

/** An entry as stored: an older copy may lack fields, its options may be loose. */
type StoredEntry = Omit<SchedulerEntry, 'url' | 'playlist' | 'options'> & { url?: string | null; playlist?: number | null; options?: unknown }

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
      playlist: e.playlist ?? null,
      setAt: e.setAt ?? null,
      takenAt: e.takenAt ?? null,
      options: readEntryOptions(e.options),
    })),
  }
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

/** Whether two schedulers are the same (the panel follows the one it was last given), compared in canonical form, key order aside; when the panel took a now entry does not count. */
export function sameScheduler(a: Scheduler | null, b: Scheduler | null): boolean {
  const plain = (s: Scheduler | null) => s && normalizeScheduler({ ...s, entries: s.entries.map((e) => ({ ...e, takenAt: null })) })
  return canonical(plain(a)) === canonical(plain(b))
}
