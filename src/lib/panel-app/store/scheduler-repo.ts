import { and, asc, eq, max } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { panelPlaylistRotation, panelSchedulers, schedulerEntries } from '../../schema.js'
import { NoSuchPanel } from '../errors.js'
import { normalizeScheduler, type Scheduler, type SchedulerEntry } from '../scheduler/model.js'

/*
 * The configured scheduler as stored: `panel_schedulers` (the standby) and
 * `scheduler_entries` (in order, by `position`). Reads never write; every
 * panel gets its scheduler when it is added (PanelRegistry.add). Which
 * changes are allowed is SchedulerEditor's to say.
 */

export class SchedulerRepo {
  constructor(private readonly db: Db) {}

  /** The panel's configured scheduler; throws for a panel that is not there. */
  get(panelId: string): Scheduler {
    const row = this.db.select().from(panelSchedulers).where(eq(panelSchedulers.panelId, panelId)).get()
    if (!row) throw new NoSuchPanel(`no panel ${panelId}`)
    const entries = this.db
      .select({
        id: schedulerEntries.id,
        type: schedulerEntries.type,
        cron: schedulerEntries.cron,
        image: schedulerEntries.image,
        url: schedulerEntries.url,
        playlist: schedulerEntries.playlist,
        options: schedulerEntries.options,
        setAt: schedulerEntries.setAt,
      })
      .from(schedulerEntries)
      .where(eq(schedulerEntries.panelId, panelId))
      .orderBy(asc(schedulerEntries.position))
      .all()
    return normalizeScheduler({ standby: row.standby, entries: entries.map((e) => ({ ...e, takenAt: null })) })
  }

  /** The standby and the entries, in this order, replacing all there were (the entries get new ids). A playlist entry's rotation row is there before the panel can take from it. */
  replace(panelId: string, scheduler: Scheduler): void {
    this.db.transaction((tx) => {
      tx.insert(panelSchedulers)
        .values({ panelId, standby: scheduler.standby })
        .onConflictDoUpdate({ target: panelSchedulers.panelId, set: { standby: scheduler.standby } })
        .run()
      tx.delete(schedulerEntries).where(eq(schedulerEntries.panelId, panelId)).run()
      if (scheduler.entries.length) {
        tx.insert(schedulerEntries)
          .values(scheduler.entries.map((e, position) => ({ panelId, position, ...columns(e) })))
          .run()
      }
      this.ensureRotations(tx, panelId, scheduler.entries)
    })
  }

  /** One entry added at the end (with its new id); a playlist entry gets its rotation row. */
  append(panelId: string, entry: SchedulerEntry): number {
    return this.db.transaction((tx) => {
      const last = tx.select({ position: max(schedulerEntries.position) }).from(schedulerEntries).where(eq(schedulerEntries.panelId, panelId)).get()
      const position = (last?.position ?? -1) + 1
      const id = tx.insert(schedulerEntries).values({ panelId, position, ...columns(entry) }).returning({ id: schedulerEntries.id }).get().id
      this.ensureRotations(tx, panelId, [entry])
      return id
    })
  }

  /** One entry changed in its place; `replacingNow`: the now entry it takes the place of goes. */
  update(panelId: string, entryId: number, entry: SchedulerEntry, { replacingNow }: { replacingNow?: number } = {}): void {
    this.db.transaction((tx) => {
      if (replacingNow !== undefined) tx.delete(schedulerEntries).where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, replacingNow))).run()
      tx.update(schedulerEntries)
        .set(columns(entry))
        .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId)))
        .run()
      this.ensureRotations(tx, panelId, [entry])
    })
  }

  /** A rotation row for every playlist entry in `entries` (the panel's first take needs one). */
  private ensureRotations(tx: Parameters<Parameters<Db['transaction']>[0]>[0], panelId: string, entries: SchedulerEntry[]): void {
    for (const e of entries) {
      if (e.type === 'playlist' && e.playlist != null) {
        tx.insert(panelPlaylistRotation).values({ panelId, playlistId: e.playlist }).onConflictDoNothing().run()
      }
    }
  }

  /** Whether there was such an entry to remove. */
  remove(panelId: string, entryId: number): boolean {
    return this.db.delete(schedulerEntries).where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId))).run().changes > 0
  }

  /** The now entry `now` goes, if it is still the same one (its id and `setAt`: not a newer one set meanwhile). */
  removeNowIf(panelId: string, now: SchedulerEntry): void {
    this.db
      .delete(schedulerEntries)
      .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, now.id), eq(schedulerEntries.setAt, now.setAt!)))
      .run()
  }
}

/** An entry's columns (its id, position and panel aside; `takenAt` is the followed copy's, never stored here). */
function columns(e: Omit<SchedulerEntry, 'id'>) {
  return { type: e.type, cron: e.cron, image: e.image, url: e.url, playlist: e.playlist, setAt: e.setAt, options: e.options }
}
