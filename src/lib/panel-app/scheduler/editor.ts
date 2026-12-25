import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkUrl, intake, optionsOf, type PictureChange } from '../pictures/source.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { sameOptions } from '../render/index.js'
import { MAX_ENTRIES, nowEntry, type Scheduler, type SchedulerEntry } from './model.js'
import type { SchedulerRepo } from '../store/scheduler-repo.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * The panel's configured scheduler as the web UI edits it, with the new
 * pictures a change brings: what a change may be (at most MAX_ENTRIES, one
 * now entry, a time and a picture or URL where the entry needs them). The
 * panel takes it at its next question. Stored by SchedulerRepo; each edit
 * announces `schedulerChanged` (what follows is wired in panelApp()).
 */

/** One entry as it is saved: a time for image, url, playlist and wake entries, a picture for image and now entries, a URL for url entries, the playlist it shows for playlist entries. The picture part is shared with playlist entries (pictures/source.ts). */
export interface EntryChange extends PictureChange {
  type: SchedulerEntry['type']
  cron?: string | null
  /** The playlist a playlist entry shows (its id). Null (its playlist was removed) only in a whole scheduler saved. */
  playlist?: number | null
}

/** A scheduler as it is saved. */
export interface SchedulerChange {
  standby: Scheduler['standby']
  entries: EntryChange[]
}

export class SchedulerEditor {
  constructor(
    private readonly repo: SchedulerRepo,
    private readonly playlists: PlaylistRepo,
    private readonly transaction: Transaction,
    private readonly pictures: PictureLibrary,
    /** When an edit happens: a now entry's `setAt`. */
    private readonly clock: Clock,
    private readonly events: PanelEvents,
  ) {}

  /** The panel's configured scheduler. */
  get(panelId: string): Scheduler {
    return this.repo.get(panelId)
  }

  /**
   * Saves the whole scheduler and the new pictures it shows, in one step.
   * Its entries replace all there were (with new ids). A now entry keeps the
   * time it was set while its picture stays the same. Every new picture is
   * checked before anything is stored. A playlist entry may pick none: one
   * whose playlist was removed does not keep the rest from being saved.
   */
  replace(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = this.clock.now()): Scheduler {
    if (input.entries.length > MAX_ENTRIES) throw new InvalidInput(`at most ${MAX_ENTRIES} entries`)
    if (input.entries.filter((e) => e.type === 'now').length > 1) throw new InvalidInput('at most one now entry')
    const resolve = intake(this.pictures, panelId, pictures)
    const oldNow = nowEntry(this.repo.get(panelId))
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve, oldNow, at))
    this.transaction(() => {
      resolve.store()
      this.repo.replace(panelId, { standby: input.standby, entries })
    })
    this.changed(panelId, 'its new scheduler')
    return this.repo.get(panelId)
  }

  /**
   * Adds one entry at the end (with its new picture, if it brings one). A
   * now entry takes the place of the one there was.
   */
  add(panelId: string, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const scheduler = this.repo.get(panelId)
    const oldNow = nowEntry(scheduler)
    if (input.type === 'now' && oldNow) return this.update(panelId, oldNow.id, input, pictures, at)
    if (scheduler.entries.length >= MAX_ENTRIES) throw new InvalidInput(`at most ${MAX_ENTRIES} entries`)
    const resolve = intake(this.pictures, panelId, pictures)
    const entry = this.entryOf('the entry', picking(input), resolve, null, at)
    const id = this.transaction(() => {
      resolve.store()
      return this.repo.append(panelId, entry)
    })
    this.changed(panelId, 'a new scheduler entry')
    return { ...entry, id }
  }

  /**
   * Changes one entry, in its place (with its new picture, if it brings
   * one). Turned into a now entry, it takes the place of the one there was.
   */
  update(panelId: string, entryId: number, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const scheduler = this.repo.get(panelId)
    const old = scheduler.entries.find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    const resolve = intake(this.pictures, panelId, pictures)
    const entry = this.entryOf('the entry', picking(input), resolve, old.type === 'now' ? old : null, at)
    const other = nowEntry(scheduler)
    this.transaction(() => {
      resolve.store()
      this.repo.update(panelId, entryId, entry, { replacingNow: entry.type === 'now' && other && other.id !== entryId ? other.id : undefined })
    })
    this.changed(panelId, 'a changed scheduler entry')
    return { ...entry, id: entryId }
  }

  /** Removes one entry. */
  remove(panelId: string, entryId: number): void {
    if (!this.repo.remove(panelId, entryId)) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    this.changed(panelId, 'a removed scheduler entry')
  }

  private changed(panelId: string, what: string): void {
    this.events.emit({ type: 'schedulerChanged', panelId, what })
  }

  /** An entry from its change: a now entry keeps `oldNow`'s set time while its picture and options stay the same; a playlist entry's playlist is there (or none is picked). */
  private entryOf(
    what: string,
    e: EntryChange,
    resolve: { picture: (what: string, e: PictureChange) => string },
    oldNow: SchedulerEntry | null,
    at: number,
  ): SchedulerEntry {
    const options = optionsOf(what, e.options)
    if (e.type === 'now') {
      const image = resolve.picture(what, e)
      const same = oldNow && oldNow.image === image && sameOptions(oldNow.options, options)
      const setAt = same && oldNow.setAt ? oldNow.setAt : toIso(at)
      return { id: 0, type: 'now', cron: null, image, url: null, playlist: null, setAt, takenAt: null, options }
    }
    if (!e.cron) throw new InvalidInput(`${what}: ${e.type === 'wake' ? 'a wake' : `an ${e.type}`} entry needs a time (cron)`)
    const image = e.type === 'image' ? resolve.picture(what, e) : null
    const url = e.type === 'url' ? checkUrl(what, e.url) : null
    let playlist: number | null = null
    if (e.type === 'playlist' && e.playlist != null) {
      if (!this.playlists.get(e.playlist)) throw new InvalidInput(`${what}: no playlist ${e.playlist}`)
      playlist = e.playlist
    }
    return { id: 0, type: e.type, cron: e.cron, image, url, playlist, setAt: null, takenAt: null, options }
  }
}

/** A single entry added or changed: a playlist entry has to pick its playlist. */
function picking(e: EntryChange): EntryChange {
  if (e.type === 'playlist' && e.playlist == null) throw new InvalidInput('the entry: a playlist entry needs a playlist')
  return e
}
