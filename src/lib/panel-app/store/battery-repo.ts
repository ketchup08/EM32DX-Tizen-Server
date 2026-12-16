import { eq } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { panelBattery } from '../../schema.js'
import { type BatteryRecord, newActivity, newRecord } from '../battery/model.js'

/** Each panel's activity and battery readings as stored (`panel_battery`); a new record until the first is saved. */
export class BatteryRepo {
  constructor(private readonly db: Db) {}

  get(panelId: string): BatteryRecord {
    const row = this.db.select().from(panelBattery).where(eq(panelBattery.panelId, panelId)).get()
    if (!row) return newRecord()
    // Activity fields added since the row was written start at their defaults.
    return { activity: { ...newActivity(), ...row.activity }, runs: row.runs, open: row.open, last: row.last }
  }

  put(panelId: string, rec: BatteryRecord): void {
    this.db.insert(panelBattery).values({ panelId, ...rec }).onConflictDoUpdate({ target: panelBattery.panelId, set: rec }).run()
  }
}
