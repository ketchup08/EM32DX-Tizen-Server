import { eq } from 'drizzle-orm'
import type { AppState } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { panelState } from '../../schema.js'
import { NoSuchPanel } from '../errors.js'
import { normalizeScheduler } from '../scheduler/model.js'

/** The panel's app as stored (`panel_state`): every panel gets its row when it is added (PanelRegistry.add); reads never write. */
export class PanelStateRepo {
  constructor(private readonly db: Db) {}

  /** Throws for a panel that is not there. */
  get(panelId: string): AppState {
    const row = this.db.select().from(panelState).where(eq(panelState.panelId, panelId)).get()
    if (!row) throw new NoSuchPanel(`no panel ${panelId}`)
    const { panelId: _, ...state } = row
    return { ...state, scheduler: state.scheduler && normalizeScheduler(state.scheduler) }
  }

  put(panelId: string, state: AppState): void {
    this.db.insert(panelState).values({ panelId, ...state }).onConflictDoUpdate({ target: panelState.panelId, set: state }).run()
  }
}
