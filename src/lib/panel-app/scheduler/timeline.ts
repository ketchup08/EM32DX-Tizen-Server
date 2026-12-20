import { lastOccurrence, MAX_AHEAD_MS, nextOccurrence, nowEntry, PICTURE_TYPES, type Scheduler, type SchedulerEntry, type Standby } from './model.js'
import { layeredOptions, type RenderOptions } from '../render/index.js'
import type { Timings } from '../timings.js'

/*
 * The scheduler evaluated for one moment: what the panel shows, whether its
 * now entry is over, and when it wakes next. Pure: what it needs of the
 * database (the pictures there are, the url downloads) comes in.
 *
 * The early window. Alarms ring a little early, and in a deep sleep the
 * panel's clock gains, so a panel just woken (or started) may ask moments
 * before the entry it woke for. An entry due within the early window
 * (`sleep.earlyMs`, `sleep.earlyDeepMs` in deep sleep) then counts as come:
 * the panel draws it at once instead of drawing the old picture and waking
 * again moments later (Frame's _change_early). The window counts:
 * - when the panel was just woken (`fresh`);
 * - when its picture is already on the screen (sticky: a fresh wake drew it,
 *   and the panel's next questions keep it);
 * - for the next wake whenever the picture shown is the one within the window
 *   (the panel does not wake again for what it shows).
 */

/** Looking back for the latest entry that came: a yearly entry still counts. */
const LOOK_BACK_MS = 366 * 86_400_000

/** A url's last download: the picture, and the time of the entry it was downloaded for. */
export interface Download {
  fileId: string
  forAt: number
}
export type Downloads = ReadonlyMap<string, Download>

/** What the panel shows: its now entry's picture, the latest picture entry's, or the default picture. */
export type Current =
  | { from: 'now'; entry: SchedulerEntry; fileId: string }
  /** `entry.image` is `fileId`, for a url entry its download's, for a playlist entry the playlist's. */
  | { from: 'entry'; entry: SchedulerEntry; fileId: string; at: number }
  | { from: 'default' }

export interface TimelineInput {
  /** The scheduler the panel follows (its now entry with `takenAt`). */
  scheduler: Scheduler
  now: number
  /** Just started or woken (isFreshWake): an entry due within the early window counts as come. */
  fresh: boolean
  /** The picture on the screen as `nameOf` names it, null for none: an early picture already up stays. */
  shown: string | null
  /** A pick's name as the screen knows it (the render name, with presentation and screen size). */
  nameOf: (pick: Current) => string
  /** Whether the picture is there: an entry whose picture is gone shows the default. */
  hasPicture: (fileId: string) => boolean
  /** url → its last download: a url entry not downloaded yet does not count. */
  downloads: Downloads
  /**
   * The playlist a playlist entry shows, for its occurrence at `at`: the
   * picture that occurrence brings (the next one when it was not taken yet,
   * else the one taken last; PlaylistRotation.pictureFor) and its entry's
   * options, over the entry's. A playlist entry without a picture does not count.
   */
  playlistOf: (entry: SchedulerEntry, at: number) => { picture: string | null; options: RenderOptions }
  sleep: Timings['sleep']
}

export interface Timeline {
  current: Current
  /** The early window for this scheduler. */
  earlyMs: number
  /** The now entry is over (an image or url entry came after it was taken): remove it. */
  nowExpired: boolean
  /** The next wake, at most MAX_AHEAD_MS away; it skips the early window when `current` is the picture within it. */
  nextWake: number
  /** The next image, url or playlist entry (status: nextImageAt). */
  nextPictureAt: number | null
}

/** How soon an entry counts as the current wake's. */
export function earlyMs(standby: Standby, sleep: Timings['sleep']): number {
  return standby === 'deep' ? sleep.earlyDeepMs : sleep.earlyMs
}

/** The next entry after `now + skip` (any type: a wake entry too), else MAX_AHEAD_MS from now. */
export function wakeAfter(scheduler: Scheduler, now: number, skip: number): number {
  const until = now + MAX_AHEAD_MS
  return nextOccurrence(scheduler, now + skip, until)?.at ?? until
}

export function evaluate(input: TimelineInput): Timeline {
  const { scheduler, now } = input
  const early = earlyMs(scheduler.standby, input.sleep)
  const strict = pictureAt(input, 0, early)
  const ahead = pictureAt(input, early, early)
  const aheadName = input.nameOf(ahead)
  const takeEarly = input.fresh || aheadName === input.shown
  // Shows what is within the window anyway (taken, or the same picture as without it): no wake for it.
  const skipEarly = takeEarly || input.nameOf(strict) === aheadName
  return {
    current: takeEarly ? ahead : strict,
    earlyMs: early,
    // Only a fresh wake ends the now entry early; the sticky rule keeps a picture, it removes nothing.
    nowExpired: nowOver(scheduler, now + (input.fresh ? early : 0), early),
    nextWake: wakeAfter(scheduler, now, skipEarly ? early : 0),
    nextPictureAt: nextOccurrence(scheduler, now, now + MAX_AHEAD_MS, PICTURE_TYPES)?.at ?? null,
  }
}

/**
 * Whether an image or url entry has come, up to `until`, since the panel
 * took the now entry. One due within the early window of the wake that took
 * it (`takenAt + early`) is that wake's, not one after it.
 */
function nowOver(scheduler: Scheduler, until: number, early: number): boolean {
  const takenAt = nowEntry(scheduler)?.takenAt
  if (!takenAt) return false
  const taken = Date.parse(takenAt)
  const last = lastOccurrence(scheduler, until, taken, PICTURE_TYPES)
  return !!last && last.at > taken + early
}

/** What shows counting entries due up to `window` ahead as come. */
function pictureAt(input: TimelineInput, window: number, early: number): Current {
  const { scheduler, now } = input
  const current = nowEntry(scheduler)
  if (current?.image && input.hasPicture(current.image) && !nowOver(scheduler, now + window, early)) {
    return { from: 'now', entry: current, fileId: current.image }
  }
  const entries = scheduler.entries.flatMap((e) => {
    if (e.type === 'playlist') {
      // Its own latest occurrence decides its picture: a new one if that occurrence was not taken yet.
      const came = lastOccurrence({ ...scheduler, entries: [e] }, now + window, now - LOOK_BACK_MS, ['playlist'])
      if (!came) return []
      const playlist = input.playlistOf(e, came.at)
      return playlist.picture ? [{ ...e, image: playlist.picture, options: layeredOptions(e.options, playlist.options) }] : []
    }
    const fileId = e.type === 'image' ? e.image : e.type === 'url' && e.url ? (input.downloads.get(e.url)?.fileId ?? null) : null
    return fileId ? [{ ...e, image: fileId }] : []
  })
  const last = lastOccurrence({ ...scheduler, entries }, now + window, now - LOOK_BACK_MS, PICTURE_TYPES)
  if (last && input.hasPicture(last.entry.image!)) return { from: 'entry', entry: last.entry, fileId: last.entry.image!, at: last.at }
  return { from: 'default' }
}

/**
 * The url pictures to download for `now`: the latest picture entry's that
 * has come (for a panel just woken, `fresh`, within the early window too)
 * when it is a url entry not downloaded for that time yet, and those of url
 * entries never downloaded (for the last time they came, so that the next
 * time downloads them again). So every time a url entry comes its picture is
 * downloaded anew, and may be a different one.
 */
export function dueDownloads(scheduler: Scheduler, downloads: Downloads, now: number, fresh: boolean, sleep: Timings['sleep']): { url: string; forAt: number }[] {
  const entries = scheduler.entries.filter((e) => e.type === 'url' && e.url && e.cron)
  if (!entries.length) return []
  const until = now + (fresh ? earlyMs(scheduler.standby, sleep) : 0)
  const since = now - LOOK_BACK_MS
  const due = new Map<string, number>()
  for (const e of entries) {
    if (!downloads.has(e.url!)) due.set(e.url!, lastOccurrence({ ...scheduler, entries: [e] }, until, since, ['url'])?.at ?? 0)
  }
  const last = lastOccurrence(scheduler, until, since, PICTURE_TYPES)
  const url = last?.entry.type === 'url' ? last.entry.url : null
  if (last && url && (downloads.get(url)?.forAt ?? -Infinity) < last.at) due.set(url, last.at)
  return [...due].map(([url, forAt]) => ({ url, forAt }))
}
