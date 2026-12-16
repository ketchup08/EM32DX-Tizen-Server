import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkImage } from '../pictures/image-file.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { activeOptions, entryOptionsSchema, type RenderOptions, sameOptions } from '../render/index.js'
import { MAX_ENTRIES, nowEntry, type Scheduler, type SchedulerEntry } from './model.js'
import type { SchedulerRepo } from '../store/scheduler-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * The panel's configured scheduler as the web UI edits it, with the new
 * pictures a change brings: what a change may be (at most MAX_ENTRIES, one
 * now entry, a time and a picture or URL where the entry needs them). The
 * panel takes it at its next question. Stored by SchedulerRepo; each edit
 * announces `schedulerChanged` (what follows is wired in panelApp()).
 */

/** A picture as it is saved: a stored one (`image`) or a new one (`upload`), and how it is shown. */
interface PictureChange {
  image?: string | null
  upload?: number | null
  /** Render options of level `entry`; any left out are the panel's or the defaults. */
  options?: RenderOptions
}

/** One entry as it is saved: a time for image, url and wake entries, a picture for image and now entries, a URL for url entries. */
export interface EntryChange extends PictureChange {
  type: SchedulerEntry['type']
  cron?: string | null
  url?: string | null
}

/** A scheduler as it is saved. */
export interface SchedulerChange {
  standby: Scheduler['standby']
  entries: EntryChange[]
}

export class SchedulerEditor {
  constructor(
    private readonly repo: SchedulerRepo,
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
   * checked before anything is stored.
   */
  replace(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = this.clock.now()): Scheduler {
    if (input.entries.length > MAX_ENTRIES) throw new InvalidInput(`at most ${MAX_ENTRIES} entries`)
    if (input.entries.filter((e) => e.type === 'now').length > 1) throw new InvalidInput('at most one now entry')
    const resolve = this.intake(panelId, pictures)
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
    const resolve = this.intake(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, null, at)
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
    const resolve = this.intake(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, old.type === 'now' ? old : null, at)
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

  /**
   * New pictures sent with a change, checked at once (before anything is
   * stored); `picture` resolves an entry's picture to a file id: a stored one
   * (`image`) or a new one (`upload`, its index). `store` keeps the new ones.
   */
  private intake(panelId: string, pictures: NewPicture[]) {
    const checked = pictures.map((p) => ({ ...p, ...checkImage(p.data) }))
    const known = new Set(this.pictures.list(panelId).map((i) => i.fileId))
    return {
      picture: (what: string, e: PictureChange): string => {
        if (e.upload === undefined || e.upload === null) {
          if (!e.image) throw new InvalidInput(`${what}: a picture entry needs a picture`)
          if (!known.has(e.image)) throw new InvalidInput(`${what}: no stored picture ${e.image}`)
          return e.image
        }
        const picture = checked[e.upload]
        if (!picture) throw new InvalidInput(`${what}: no new picture ${e.upload} was sent`)
        return picture.fileId
      },
      store: () => {
        for (const picture of checked) this.pictures.store(panelId, picture)
      },
    }
  }

  /** An entry from its change: a now entry keeps `oldNow`'s set time while its picture and options stay the same. */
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
      return { id: 0, type: 'now', cron: null, image, url: null, setAt, takenAt: null, options }
    }
    if (!e.cron) throw new InvalidInput(`${what}: ${e.type === 'wake' ? 'a wake' : `an ${e.type}`} entry needs a time (cron)`)
    const image = e.type === 'image' ? resolve.picture(what, e) : null
    const url = e.type === 'url' ? checkUrl(what, e.url) : null
    return { id: 0, type: e.type, cron: e.cron, image, url, setAt: null, takenAt: null, options }
  }
}

/** An entry's options: only those of level `entry`, each possible; a layout's settings only while it is chosen. */
function optionsOf(what: string, options: RenderOptions | undefined): RenderOptions {
  const checked = entryOptionsSchema.safeParse(options ?? {})
  if (!checked.success) {
    const issue = checked.error.issues[0]!
    throw new InvalidInput(`${what}: options.${issue.path.join('.')}: ${issue.message}`)
  }
  return activeOptions(checked.data)
}

/** A url entry's URL: http or https. */
function checkUrl(what: string, url: string | null | undefined): string {
  const text = (url ?? '').trim()
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new InvalidInput(`${what}: a url entry needs a URL to download its picture from`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new InvalidInput(`${what}: only http and https URLs`)
  return text
}
