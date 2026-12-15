import { and, asc, eq } from 'drizzle-orm'
import type { Clock } from '../clock.js'
import type { Db } from '../db.js'
import { panelSchedulers, schedulerEntries } from '../schema.js'
import { toIso } from '../time.js'
import { NoSuchEntry, PanelAppError } from './errors.js'
import { checkImage } from './image-file.js'
import type { NewPicture, PictureLibrary } from './picture-library.js'
import { presentationKey, presentationOf, type PresentationType } from './presentation.js'
import { entryColumns, MAX_ENTRIES, normalizeScheduler, nowEntry, type Scheduler, type SchedulerEntry } from './scheduler.js'

/*
 * The panel's configured scheduler (`panel_schedulers`, `scheduler_entries`)
 * as the web UI edits it, with the new pictures a change brings. The panel
 * takes it at its next question. Which pictures are left unused after a
 * change is the caller's to prune.
 */

/** A picture as it is saved: a stored one (`image`) or a new one (`upload`), and how it is shown. */
interface PictureChange {
  image?: string | null
  upload?: number | null
  presentationType?: PresentationType
  /** The type's settings; any left out are its defaults. */
  presentationConfig?: Record<string, unknown>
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
    private readonly db: Db,
    private readonly pictures: PictureLibrary,
    /** When an edit happens: a now entry's `setAt`. */
    private readonly clock: Clock,
    /** After each edit: the pictures left unused are pruned (PicturePruner). */
    private readonly changed: (panelId: string) => void = () => {},
  ) {}

  /** The panel's configured scheduler; every panel gets the default one when it is added (PanelRegistry.add). */
  get(panelId: string): Scheduler {
    const row = this.db.select().from(panelSchedulers).where(eq(panelSchedulers.panelId, panelId)).get()
    if (!row) throw new PanelAppError(`no panel ${panelId}`)
    const entries = this.db
      .select({
        id: schedulerEntries.id,
        type: schedulerEntries.type,
        cron: schedulerEntries.cron,
        image: schedulerEntries.image,
        url: schedulerEntries.url,
        presentationType: schedulerEntries.presentationType,
        presentationConfig: schedulerEntries.presentationConfig,
        setAt: schedulerEntries.setAt,
      })
      .from(schedulerEntries)
      .where(eq(schedulerEntries.panelId, panelId))
      .orderBy(asc(schedulerEntries.position))
      .all()
    return normalizeScheduler({ standby: row.standby, entries: entries.map((e) => ({ ...e, takenAt: null })) })
  }

  /**
   * Saves the whole scheduler and the new pictures it shows, in one step.
   * Its entries replace all there were (with new ids). A now entry keeps the
   * time it was set while its picture stays the same. Every new picture is
   * checked before anything is stored.
   */
  replace(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = this.clock.now()): Scheduler {
    if (input.entries.length > MAX_ENTRIES) throw new PanelAppError(`at most ${MAX_ENTRIES} entries`)
    if (input.entries.filter((e) => e.type === 'now').length > 1) throw new PanelAppError('at most one now entry')
    const resolve = this.intake(panelId, pictures)
    const oldNow = nowEntry(this.get(panelId))
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve, oldNow, at))
    resolve.store()
    this.store(panelId, { standby: input.standby, entries })
    this.changed(panelId)
    return this.get(panelId)
  }

  /**
   * Adds one entry at the end (with its new picture, if it brings one). A
   * now entry takes the place of the one there was.
   */
  add(panelId: string, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const scheduler = this.get(panelId)
    const oldNow = nowEntry(scheduler)
    if (input.type === 'now' && oldNow) return this.update(panelId, oldNow.id, input, pictures, at)
    if (scheduler.entries.length >= MAX_ENTRIES) throw new PanelAppError(`at most ${MAX_ENTRIES} entries`)
    const resolve = this.intake(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, null, at)
    resolve.store()
    const position = scheduler.entries.length
    const { id } = this.db
      .insert(schedulerEntries)
      .values({ panelId, position, ...entryColumns(entry) })
      .returning({ id: schedulerEntries.id })
      .get()
    this.changed(panelId)
    return { ...entry, id }
  }

  /**
   * Changes one entry, in its place (with its new picture, if it brings
   * one). Turned into a now entry, it takes the place of the one there was.
   */
  update(panelId: string, entryId: number, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const scheduler = this.get(panelId)
    const old = scheduler.entries.find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    const resolve = this.intake(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, old.type === 'now' ? old : null, at)
    resolve.store()
    this.db.transaction((tx) => {
      const other = nowEntry(scheduler)
      if (entry.type === 'now' && other && other.id !== entryId) tx.delete(schedulerEntries).where(eq(schedulerEntries.id, other.id)).run()
      tx.update(schedulerEntries)
        .set(entryColumns(entry))
        .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId)))
        .run()
    })
    this.changed(panelId)
    return { ...entry, id: entryId }
  }

  /** Removes one entry. */
  remove(panelId: string, entryId: number): void {
    const removed = this.db
      .delete(schedulerEntries)
      .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId)))
      .run()
    if (!removed.changes) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    this.changed(panelId)
  }

  /** Removes the now entry the panel took once an image entry came after it (`setAt`: only that one, not a newer one set meanwhile). */
  removeNow(panelId: string, now: SchedulerEntry): void {
    this.db
      .delete(schedulerEntries)
      .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, now.id), eq(schedulerEntries.setAt, now.setAt!)))
      .run()
  }

  /** Standby and entries, in this order, replacing what there was. */
  private store(panelId: string, scheduler: Scheduler): void {
    this.db.transaction((tx) => {
      tx.insert(panelSchedulers)
        .values({ panelId, standby: scheduler.standby })
        .onConflictDoUpdate({ target: panelSchedulers.panelId, set: { standby: scheduler.standby } })
        .run()
      tx.delete(schedulerEntries).where(eq(schedulerEntries.panelId, panelId)).run()
      if (scheduler.entries.length) {
        tx.insert(schedulerEntries)
          .values(scheduler.entries.map((e, position) => ({ panelId, position, ...entryColumns(e) })))
          .run()
      }
    })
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
          if (!e.image) throw new PanelAppError(`${what}: a picture entry needs a picture`)
          if (!known.has(e.image)) throw new PanelAppError(`${what}: no stored picture ${e.image}`)
          return e.image
        }
        const picture = checked[e.upload]
        if (!picture) throw new PanelAppError(`${what}: no new picture ${e.upload} was sent`)
        return picture.fileId
      },
      store: () => {
        for (const picture of checked) this.pictures.store(panelId, picture)
      },
    }
  }

  /** An entry from its change: a now entry keeps `oldNow`'s set time while its picture and presentation stay the same. */
  private entryOf(
    what: string,
    e: EntryChange,
    resolve: { picture: (what: string, e: PictureChange) => string },
    oldNow: SchedulerEntry | null,
    at: number,
  ): SchedulerEntry {
    const shown = presentationOf(e)
    if (e.type === 'now') {
      const image = resolve.picture(what, e)
      const same = oldNow && oldNow.image === image && presentationKey(presentationOf(oldNow)) === presentationKey(shown)
      const setAt = same && oldNow.setAt ? oldNow.setAt : toIso(at)
      return { id: 0, type: 'now', cron: null, image, url: null, ...shown, setAt, takenAt: null }
    }
    if (!e.cron) throw new PanelAppError(`${what}: ${e.type === 'wake' ? 'a wake' : `an ${e.type}`} entry needs a time (cron)`)
    const image = e.type === 'image' ? resolve.picture(what, e) : null
    const url = e.type === 'url' ? checkUrl(what, e.url) : null
    return { id: 0, type: e.type, cron: e.cron, image, url, ...shown, setAt: null, takenAt: null }
  }
}

/** A url entry's URL: http or https. */
function checkUrl(what: string, url: string | null | undefined): string {
  const text = (url ?? '').trim()
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new PanelAppError(`${what}: a url entry needs a URL to download its picture from`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new PanelAppError(`${what}: only http and https URLs`)
  return text
}
