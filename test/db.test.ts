import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { openDb } from '../src/lib/db.js'
import { PanelRegistry } from '../src/lib/panels/registry.js'
import { panelState } from '../src/lib/schema.js'

describe('database', () => {
  it('applies the migrations to an empty database', () => {
    const db = openDb(':memory:')
    const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    const names = tables.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['panels', 'panel_state', 'panel_packages', 'panel_schedulers', 'scheduler_entries', 'scheduler_images', 'certificates', 'panel_log']))
    expect(names).not.toContain('settings')
  })

  it('removes a panel’s state with the panel', () => {
    const db = openDb(':memory:')
    const panels = new PanelRegistry(db)
    const panel = panels.add({ name: 'A', host: '10.0.0.5' })
    expect(db.select().from(panelState).where(eq(panelState.panelId, panel.id)).all()).toHaveLength(1)
    panels.remove(panel.id)
    expect(db.select().from(panelState).all()).toHaveLength(0)
  })
})
