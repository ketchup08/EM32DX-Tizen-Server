import { and, desc, eq, sql } from 'drizzle-orm'
import type { LogEntry } from '../../api-schemas.js'
import type { Clock } from '../../clock.js'
import type { Db } from '../../db.js'
import { panelLog } from '../../schema.js'
import { toIso } from '../../time.js'

/** The app's reports (and a few server events: downloads, installs) kept per panel. */
export const KEEP_LOG = 200

/** The panel's log in the database (`panel_log`): what the app reported, newest first. */
export class PanelLog {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  /** Adds an entry; only the latest KEEP_LOG per panel are kept. `data`: JSON text. */
  add(panelId: string, event: string, data: string): void {
    this.db.insert(panelLog).values({ panelId, at: toIso(this.clock.now()), event, data }).run()
    const oldest = this.db
      .select({ id: panelLog.id })
      .from(panelLog)
      .where(eq(panelLog.panelId, panelId))
      .orderBy(desc(panelLog.id))
      .limit(1)
      .offset(KEEP_LOG)
    this.db
      .delete(panelLog)
      .where(and(eq(panelLog.panelId, panelId), sql`${panelLog.id} <= (${oldest})`))
      .run()
  }

  /** The latest `limit` entries, newest first. */
  latest(panelId: string, limit = 50): LogEntry[] {
    const rows = this.db
      .select({ at: panelLog.at, event: panelLog.event, data: panelLog.data })
      .from(panelLog)
      .where(eq(panelLog.panelId, panelId))
      .orderBy(desc(panelLog.id))
      .limit(limit)
      .all()
    return rows.map((r) => ({ at: r.at, event: r.event, data: safeJson(r.data) }))
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
