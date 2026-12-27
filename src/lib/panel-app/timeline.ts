import type { ImageInfo, LogEntry } from '../api-schemas.js'
import type { Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import { NothingToDo, NoSuchPicture } from './errors.js'
import { pickedPlaylist } from './playlist/model.js'
import type { PlaylistRotation } from './playlist/rotation.js'
import { pictureOfName } from './pictures/render-specs.js'
import type { PictureLibrary } from './pictures/library.js'
import type { PanelScreen } from './pictures/panel-screen.js'
import { MAX_AHEAD_MS, type Scheduler, type SchedulerEntry } from './scheduler/model.js'
import { nextRun, parseCron } from './scheduler/cron.js'
import type { SchedulerEditor } from './scheduler/editor.js'
import type { PanelLog } from './store/panel-log.js'
import type { PanelStateStore } from './lifecycle/state-store.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'

/*
 * A panel's timeline: the work it shows now, the works that come after it in
 * its line (the scheduler's entries and the playlists they pick, in the order
 * they come), and the recent display history (the panel's log: what the app
 * showed, and the timeline's own actions). Pure reads: taking a picture (a
 * playlist's cursor) is not done here — the upcoming walk only peeks at what
 * the rotation would give, so reading a timeline never changes the panel.
 *
 * A work carries its picture and its title, and nothing else: the server keeps
 * no author or year for a picture, and the timeline does not invent any.
 */

/** One work on a panel's timeline: its picture and its title. */
export interface TimelineWork {
  /** The picture (its file id, the one the panel serves). */
  pictureId: string
  /** The picture's title; empty when it has none. */
  title: string
}

/** One entry of the recent history: what the app showed, or a timeline action. */
export interface TimelineEntry {
  /** When it happened. */
  at: string
  /** `shown`/`displayed` from the app, or `timeline` for an action of this API. */
  event: string
  /** The picture shown (the app reports the rendered name; its picture is the id in front), or null. */
  pictureId: string | null
  /** Its title, when the picture is still kept (or the action logged one). */
  title: string | null
  /** For a `timeline` entry: which action asked for the picture. */
  action: 'show' | 'skip' | 'back' | null
}

/** What a panel's timeline is: the current work, what comes next, the recent history. */
export interface TimelineView {
  /** The work the panel shows now (null when it shows no picture yet). */
  current: TimelineWork | null
  /** The works after it, in the order they come. */
  upcoming: TimelineWork[]
  /** The recent history, newest first. */
  recent: TimelineEntry[]
}

export interface TimelineOptions {
  /** How many upcoming works (at most 50). */
  upcoming?: number
  /** How many recent entries (at most 200). */
  recent?: number
}

const DEFAULT_UPCOMING = 20
const DEFAULT_RECENT = 10
/** The log is kept to this many entries per panel; reading all of it is cheap and lets the filter below count the real recent ones. */
const LOG_LIMIT = 200

/** What the timeline needs of the panel app: one service per job, as `PanelStatus` gets its. */
export interface TimelineParts {
  states: PanelStateStore
  schedulers: SchedulerEditor
  playlistRotation: PlaylistRotation
  pictures: PictureLibrary
  downloads: UrlPictureRepo
  screen: PanelScreen
  panelLog: PanelLog
  clock: Clock
}

/** A panel's timeline, built from the panel app's services (context.ts). */
export class PanelTimeline {
  constructor(private readonly p: TimelineParts) {}

  /**
   * The panel's timeline now: what it shows, the works after it (up to
   * `upcoming`, in order), and the recent display history (up to `recent`,
   * newest first). It reads only: a playlist entry's upcoming pictures are
   * peeked at, not taken, so the rotation goes on where it is.
   */
  get(panel: Panel, options: TimelineOptions = {}, now = this.p.clock.now()): TimelineView {
    const scheduler = this.p.schedulers.get(panel.id)
    const state = this.p.states.get(panel.id)
    const showing = this.p.screen.evaluate(panel, state, scheduler, now).showing
    const current = showing.from === 'default' ? null : { pictureId: showing.image.fileId, title: showing.image.title }
    return {
      current,
      upcoming: this.upcoming(panel, scheduler, current, now, options.upcoming ?? DEFAULT_UPCOMING),
      recent: this.recent(panel.id, options.recent ?? DEFAULT_RECENT),
    }
  }

  /** Show one of the panel's works at once: it becomes the scheduler's now entry, so `/panel/next` serves it from the panel's next question, and the action is kept in the history. */
  show(panel: Panel, pictureId: string, now = this.p.clock.now()): TimelineView {
    return this.showNow(panel, pictureId, 'show', now)
  }

  /** Advance to the next work in the timeline and show it at once. */
  skip(panel: Panel, now = this.p.clock.now()): TimelineView {
    const next = this.get(panel, {}, now).upcoming[0]
    if (!next) throw new NothingToDo('there is no next work to skip to')
    return this.showNow(panel, next.pictureId, 'skip', now)
  }

  /** Show the work the panel showed before the current one (the previous entry of the history). */
  back(panel: Panel, now = this.p.clock.now()): TimelineView {
    const previous = this.previous(panel, now)
    if (!previous) throw new NothingToDo('there is no previous work to go back to')
    return this.showNow(panel, previous.pictureId, 'back', now)
  }

  /** The works after `current`, in the order they come: one entry per picture change, within a week. */
  private upcoming(panel: Panel, scheduler: Scheduler, current: TimelineWork | null, now: number, count: number): TimelineWork[] {
    if (count <= 0) return []
    const images = new Map([...this.p.pictures.list(panel.id), ...this.p.pictures.list(null)].map((i) => [i.fileId, i]))
    const downloads = this.p.downloads.downloaded(panel.id)
    const playlists = this.p.playlistRotation.list()
    const until = now + MAX_AHEAD_MS

    // What each picture entry brings at its occurrences: a picture of its own
    // (an image, or a url's last download — a url entry downloads anew each
    // time, and its later pictures are not known yet), or, for a playlist
    // entry, the playlist's next picture, which the rotation gives as the
    // entry comes around.
    type Event = { at: number; pictureId: string | null; playlistId: number | null }
    const events: Event[] = []
    for (const entry of scheduler.entries) {
      if (!entry.cron) continue
      if (entry.type === 'playlist') {
        const playlistId = pickedPlaylist(playlists, entry.playlist)
        if (playlistId === null) continue
        for (const at of occurrences(entry, now, until)) events.push({ at, pictureId: null, playlistId })
      } else if (entry.type === 'image' || entry.type === 'url') {
        const fileId = entry.type === 'image' ? entry.image : entry.url ? (downloads.get(entry.url)?.fileId ?? null) : null
        if (!fileId) continue // a url entry not downloaded yet has no picture to show
        for (const at of occurrences(entry, now, until)) events.push({ at, pictureId: fileId, playlistId: null })
      }
    }
    events.sort((a, b) => a.at - b.at)

    // One sequence per playlist, from where the panel is; the walk takes the
    // next picture as each playlist entry comes around (read-only, so the
    // rotation stays where it is).
    const playlistEvents = new Map<number, number>()
    for (const event of events) if (event.playlistId !== null) playlistEvents.set(event.playlistId, (playlistEvents.get(event.playlistId) ?? 0) + 1)
    const sequences = new Map<number, string[]>()
    const nextPlaylistPicture = (playlistId: number): string | null => {
      if (!sequences.has(playlistId)) {
        sequences.set(playlistId, this.p.playlistRotation.peekSequence(panel.id, playlistId, downloads, playlistEvents.get(playlistId) ?? 0).map((p) => p.picture))
      }
      const seq = sequences.get(playlistId)!
      return seq.length > 0 ? seq.shift()! : null
    }

    const works: TimelineWork[] = []
    let last = current?.pictureId ?? null
    for (const event of events) {
      const pictureId = event.playlistId !== null ? nextPlaylistPicture(event.playlistId) : event.pictureId
      if (!pictureId || pictureId === last) continue // no visible change (or a picture that is gone)
      const image = images.get(pictureId)
      if (!image) continue
      works.push({ pictureId, title: image.title })
      last = pictureId
      if (works.length >= count) break
    }
    return works
  }

  /** The recent display history, newest first: the app's shown/displayed reports and this API's actions, with the picture behind each. */
  private recent(panelId: string, limit: number): TimelineEntry[] {
    if (limit <= 0) return []
    const pictures = new Map(this.p.pictures.list(panelId).map((i) => [i.fileId, i]))
    return this.p.panelLog
      .latest(panelId, LOG_LIMIT)
      .filter((entry) => entry.event === 'timeline' || typeof (entry.data as { file_id?: unknown })?.file_id === 'string')
      .slice(0, limit)
      .map((entry) => this.toEntry(entry, pictures))
  }

  private toEntry(entry: LogEntry, pictures: Map<string, ImageInfo>): TimelineEntry {
    const data = entry.data && typeof entry.data === 'object' ? (entry.data as Record<string, unknown>) : {}
    const reported = typeof data.file_id === 'string' ? data.file_id : null
    // The app reports the picture as it renders it for its screen
    // (`<id>-<w>x<h>-<hash>`); the picture is the id in front of that.
    const pictureId = reported ? (pictureOfName(reported) ?? (pictures.has(reported) ? reported : null)) : null
    const title = typeof data.title === 'string' ? data.title : pictureId ? (pictures.get(pictureId)?.title ?? null) : null
    const action = entry.event === 'timeline' && typeof data.action === 'string' ? (data.action as TimelineEntry['action']) : null
    return { at: entry.at, event: entry.event, pictureId, title, action }
  }

  /** The work before the current one: the work the most recent action that shows the current one replaced, else the last picture in the history that is not the current one (null when there is none). */
  private previous(panel: Panel, now: number): TimelineWork | null {
    const current = this.get(panel, {}, now).current
    const pictures = new Map(this.p.pictures.list(panel.id).map((i) => [i.fileId, i]))
    const entries = this.p.panelLog.latest(panel.id, LOG_LIMIT)
    const parse = (entry: LogEntry) => {
      const data = entry.data && typeof entry.data === 'object' ? (entry.data as Record<string, unknown>) : {}
      const work = this.toEntry(entry, pictures)
      return { pictureId: work.pictureId, title: work.title, from: typeof data.from_file_id === 'string' ? data.from_file_id : null }
    }
    // The newest action that shows the current picture: the work it replaced is the one before it.
    for (const entry of entries) {
      if (entry.event !== 'timeline') continue
      const { pictureId, from } = parse(entry)
      if (!pictureId || pictureId !== current?.pictureId) continue
      if (from && from !== current.pictureId) return { pictureId: from, title: pictures.get(from)?.title ?? '' }
    }
    // Otherwise the last picture in the history that is not the current one.
    for (const entry of entries) {
      const { pictureId, title } = parse(entry)
      if (!pictureId) continue
      if (current && pictureId === current.pictureId) continue
      return { pictureId, title: title ?? '' }
    }
    return null
  }

  /** Check that the panel has the picture (another panel's does not count); the now entry needs it. */
  private assertPicture(panelId: string, pictureId: string): void {
    if (!this.p.pictures.get(panelId, pictureId)) throw new NoSuchPicture(`no such picture ${pictureId} on this panel`)
  }

  /** Show a picture at once by making it the scheduler's now entry, and keep the action (and the work it replaced) in the history. */
  private showNow(panel: Panel, pictureId: string, action: TimelineEntry['action'], now: number): TimelineView {
    this.assertPicture(panel.id, pictureId)
    const before = this.get(panel, {}, now).current
    if (before?.pictureId !== pictureId) {
      // The now entry is what /panel/next serves from the panel's next question; a new one replaces the old one (the editor keeps its id).
      this.p.schedulers.add(panel.id, { type: 'now', image: pictureId, options: {} })
    }
    this.p.panelLog.add(
      panel.id,
      'timeline',
      JSON.stringify({
        action,
        file_id: pictureId,
        title: this.p.pictures.get(panel.id, pictureId)?.title ?? '',
        from_file_id: before?.pictureId ?? null,
        from_title: before?.title ?? '',
      }),
    )
    return this.get(panel, {}, now)
  }
}

/** The times an entry's cron comes, strictly after `after` and at most `until` (in the server's time zone, like the scheduler). */
function occurrences(entry: SchedulerEntry, after: number, until: number): number[] {
  const cron = parseCron(entry.cron!)
  const out: number[] = []
  for (let at = nextRun(cron, after, until); at !== null; at = nextRun(cron, at, until)) out.push(at)
  return out
}