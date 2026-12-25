/*
 * A scheduler entry as the forms edit it (a draft) and as the lists show it.
 * Picture, url, playlist and wake entries come at times stored as cron
 * expressions; the usual ones ("at 07:00 on these days") are edited as a time
 * and weekdays and written back as cron, any other one as its cron text. A
 * now entry has no time: its picture shows from the panel's next wake until
 * the next picture entry.
 */
import type { EntryInput, RenderOptions, SchedulerEntry, SchedulerInput } from './api'
import { type Picture, pictureOf } from './picture'
// Plain functions, no Node: the server's own cron reading.
import { isCron, nextRun, parseCron } from '../../src/lib/panel-app/scheduler/cron'

export type EntryType = SchedulerInput['entries'][number]['type']

export const TYPE_LABELS: Record<EntryType, string> = {
  image: 'Picture',
  url: 'Picture from URL',
  playlist: 'Playlist',
  wake: 'Wake',
  now: 'Now',
}

/** The short word on a row's chip. */
export const TYPE_CHIPS: Record<EntryType, string> = { image: 'Picture', url: 'URL', playlist: 'Playlist', wake: 'Wake', now: 'Now' }

/** Monday first, as the week is read here; cron counts Sunday 0. */
export const DAYS = [
  { n: 1, label: 'Mo' },
  { n: 2, label: 'Tu' },
  { n: 3, label: 'We' },
  { n: 4, label: 'Th' },
  { n: 5, label: 'Fr' },
  { n: 6, label: 'Sa' },
  { n: 0, label: 'Su' },
]
const ALL_DAYS = DAYS.map((d) => d.n)

/** An entry being edited. */
export interface Draft {
  type: EntryType
  cron: string
  /** An image or now entry's picture; how a url or playlist entry's is shown (its options). */
  picture: Picture
  /** A url entry's URL. */
  url: string
  /** The playlist a playlist entry picks (its id); null: none yet, or its playlist was removed. */
  playlist: number | null
  /** Edited as a time and weekdays (false: as cron text). */
  simple: boolean
  time: string
  days: number[]
}

type EntryLike = { type: EntryType; cron?: string | null; image?: string | null; url?: string | null; playlist?: number | null; options?: RenderOptions }

/** "M H * * D" with single numbers for M and H: a time on some weekdays. A now entry gets 07:00 should it become a timed one. */
export function toDraft(entry: EntryLike): Draft {
  const cron = entry.cron ?? '0 7 * * *'
  const base = { type: entry.type, cron, picture: pictureOf(entry), url: entry.url ?? '', playlist: entry.playlist ?? null }
  const simple = simpleCron(cron)
  return simple ? { ...base, simple: true, ...simple } : { ...base, simple: false, time: '07:00', days: ALL_DAYS }
}

/** A cron at one time on some weekdays, as that time and those days; null for any other. */
export function simpleCron(cron: string | null | undefined): { time: string; days: number[] } | null {
  const m = cron ? /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7](?:,[0-7])*|1-5)$/.exec(cron) : null
  if (!m || Number(m[1]) > 59 || Number(m[2]) > 23) return null
  const days = m[3] === '*' ? ALL_DAYS : m[3] === '1-5' ? [1, 2, 3, 4, 5] : [...new Set(m[3]!.split(',').map((d) => Number(d) % 7))]
  return { time: `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`, days }
}

export function cronOf(draft: Draft): string {
  if (!draft.simple) return draft.cron.trim()
  const [h, m] = draft.time.split(':').map(Number)
  const days = draft.days.length === 7 ? '*' : [...draft.days].sort().join(',')
  return `${m} ${h} * * ${days}`
}

/** What a draft is missing before it can be saved; null when it is complete. */
export function draftProblem(draft: Draft, hasStored: (fileId: string) => boolean, hasPlaylist: (id: number) => boolean = () => true): string | null {
  if ((draft.type === 'image' || draft.type === 'now') && !draft.picture.file && !(draft.picture.image && hasStored(draft.picture.image)))
    return 'Choose a picture.'
  if (draft.type === 'url' && !draft.url.trim()) return 'Give the URL to download the picture from.'
  if (draft.type === 'playlist' && (draft.playlist === null || !hasPlaylist(draft.playlist))) return 'Pick a playlist.'
  if (draft.type !== 'now' && draft.simple && !draft.days.length) return 'Pick at least one day.'
  if (draft.type !== 'now' && !draft.simple && !draft.cron.trim()) return 'Give the cron expression.'
  return null
}

/** The entry to send, and its new picture if it brings one. */
export function entryInput(draft: Draft): { entry: EntryInput; file?: File } {
  const { image, file, options } = draft.picture
  if (draft.type === 'now') return file ? { entry: { type: 'now', options }, file } : { entry: { type: 'now', image, options } }
  const timed = { type: draft.type, cron: cronOf(draft) }
  if (draft.type === 'url') return { entry: { ...timed, url: draft.url.trim(), options } }
  if (draft.type === 'playlist') return { entry: { ...timed, playlist: draft.playlist, options } }
  if (draft.type === 'wake') return { entry: timed }
  return file ? { entry: { ...timed, options }, file } : { entry: { ...timed, image, options } }
}

/** The scheduler as it is, to send again (e.g. with another sleep): its entries keep their stored pictures. */
export function schedulerInput(entries: SchedulerEntry[], standby: SchedulerInput['standby']): SchedulerInput {
  return {
    standby,
    entries: entries.map((e) =>
      e.type === 'now'
        ? { type: 'now', image: e.image, options: e.options }
        : { type: e.type, cron: e.cron, image: e.image, url: e.url, playlist: e.playlist, options: e.options },
    ),
  }
}

/** The days a draft or cron comes on, in words: every day, weekdays, weekends, or the days ("Mo, We"). */
export function daysText(days: number[]): string {
  const set = new Set(days)
  if (set.size === 7) return 'every day'
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'weekdays'
  if (set.size === 2 && set.has(6) && set.has(0)) return 'weekends'
  return DAYS.filter((d) => set.has(d.n))
    .map((d) => d.label)
    .join(', ')
}

/** When an entry comes, as a row shows it: the time, and the days under it (a cron as its text). */
export function whenOf(entry: { type: EntryType; cron: string | null }): { time: string; sub: string } {
  if (entry.type === 'now') return { time: 'Now', sub: 'from the next wake until the next picture entry' }
  const simple = simpleCron(entry.cron)
  return simple ? { time: simple.time, sub: daysText(simple.days) } : { time: 'cron', sub: entry.cron ?? '' }
}

/** A year ahead: far enough for any cron that comes at all (a yearly one too). */
const LOOK_AHEAD_MS = 366 * 86_400_000

/** When an entry comes next after `at` (ms); null for a now entry, or a cron that does not come within a year. */
export function nextAt(entry: { type: EntryType; cron: string | null }, at: number): number | null {
  if (entry.type === 'now' || !entry.cron || !isCron(entry.cron)) return null
  return nextRun(parseCron(entry.cron), at, at + LOOK_AHEAD_MS)
}

/** The entries in the order they come from `at` on: the now entry first, then by their next time, those that never come last. */
export function inOrder<T extends { type: EntryType; cron: string | null }>(entries: T[], at: number): T[] {
  const key = (e: T) => (e.type === 'now' ? -1 : (nextAt(e, at) ?? Number.MAX_SAFE_INTEGER))
  return entries
    .map((e, i) => ({ e, i, k: key(e) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map(({ e }) => e)
}
