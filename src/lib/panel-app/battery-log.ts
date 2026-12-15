import { eq } from 'drizzle-orm'
import type { Db } from '../db.js'
import { panelBattery } from '../schema.js'
import {
  awakePerWake,
  type BatteryEstimate,
  type BatteryRecord,
  changeMode,
  dayPlan,
  drew,
  estimate,
  fit,
  type Mode,
  newActivity,
  newRecord,
  noteLevel,
  noteSent,
  sendsPerDay,
} from './battery.js'
import type { Scheduler } from './scheduler.js'

/**
 * Each panel's activity and battery readings (battery.ts), kept in the
 * database. The fit is made anew for each estimate: at most MAX_RUNS runs of
 * a reading per wake or half hour, and a 5×5 inverse.
 */
export class BatteryLog {
  constructor(private readonly db: Db) {}

  record(panelId: string): BatteryRecord {
    const row = this.db.select().from(panelBattery).where(eq(panelBattery.panelId, panelId)).get()
    if (!row) return newRecord()
    return { activity: { ...newActivity(), ...row.activity }, runs: row.runs, open: row.open, last: row.last }
  }

  private save(panelId: string, rec: BatteryRecord): void {
    this.db.insert(panelBattery).values({ panelId, ...rec }).onConflictDoUpdate({ target: panelBattery.panelId, set: rec }).run()
  }

  /** The panel is now `mode` (awake, or asleep in the network or with the Wi-Fi off). */
  track(panelId: string, now: number, mode: Mode, onBattery: boolean): void {
    const rec = this.record(panelId)
    if (changeMode(rec.activity, now, mode, onBattery)) this.save(panelId, rec)
  }

  /** The panel drew a picture. */
  drew(panelId: string): void {
    const rec = this.record(panelId)
    drew(rec.activity)
    this.save(panelId, rec)
  }

  /** The panel was woken over the network for a changed scheduler. */
  sent(panelId: string, now: number): void {
    const rec = this.record(panelId)
    noteSent(rec.activity, now)
    this.save(panelId, rec)
  }

  /** A reading of the level; on the charger the run on battery ends. */
  note(panelId: string, now: number, level: number, onBattery: boolean): void {
    const rec = this.record(panelId)
    if (noteLevel(rec, now, level, onBattery)) this.save(panelId, rec)
  }

  /** How long the battery lasts at `scheduler`, from `level` (null: not read yet). */
  estimate(panelId: string, level: number | null, onBattery: boolean, scheduler: Scheduler, now: number): BatteryEstimate {
    const rec = this.record(panelId)
    const plan = dayPlan(scheduler, now, awakePerWake(rec.activity), sendsPerDay(rec.activity, now))
    return estimate(rec, fit(rec.runs), level, onBattery, plan, now)
  }
}
