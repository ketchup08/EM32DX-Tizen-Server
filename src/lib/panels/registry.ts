import { randomBytes } from 'node:crypto'
import { asc, eq, sql } from 'drizzle-orm'
import type { PanelInput, PanelView } from '../api-schemas.js'
import type { Db } from '../db.js'
import type { Rotation } from '../rotation.js'
import { nowIso } from '../time.js'
import { panelOptionsSchema, readPanelOptions, type RenderOptions } from '../panel-app/render/index.js'
import { defaultScheduler } from '../panel-app/scheduler/model.js'
import { SchedulerRepo } from '../panel-app/store/scheduler-repo.js'
import { panels, panelState } from '../schema.js'

/** A panel as stored, PIN included: never send this to a client (see `PanelView`). */
export type Panel = typeof panels.$inferSelect


export class PanelError extends Error {}

/** A panel was added or changed (`removed` false), or removed. */
export type PanelChangeListener = (panelId: string, removed: boolean) => void

export class PanelRegistry {
  private readonly listeners: PanelChangeListener[] = []

  constructor(private readonly db: Db) {}

  /** `fn` runs after every change to a panel as stored: added, edited, its rotation or MAC read, removed. */
  onChange(fn: PanelChangeListener): void {
    this.listeners.push(fn)
  }

  private changed(id: string, removed = false): void {
    for (const fn of this.listeners) fn(id, removed)
  }

  list(): Panel[] {
    return this.db.select().from(panels).orderBy(asc(panels.createdAt), sql`rowid`).all().map(read)
  }

  get(id: string): Panel | null {
    const row = this.db.select().from(panels).where(eq(panels.id, id)).get()
    return row ? read(row) : null
  }

  add(input: PanelInput): Panel {
    const panel: Panel = { id: newId(), createdAt: nowIso(), mac: null, rotation: null, ...clean(input, null) }
    this.db.transaction((tx) => {
      tx.insert(panels).values(panel).run()
      tx.insert(panelState).values({ panelId: panel.id }).run()
      // The default scheduler, stored so that its entries have ids.
      new SchedulerRepo(this.db).replace(panel.id, defaultScheduler())
    })
    this.changed(panel.id)
    return panel
  }

  update(id: string, input: PanelInput): Panel {
    const old = this.get(id)
    if (!old) throw new PanelError(`no panel ${id}`)
    const { createdAt: _, id: __, ...changes } = { ...old, ...clean(input, old) }
    const updated = read(this.db.update(panels).set(changes).where(eq(panels.id, id)).returning().get()!)
    this.changed(id)
    return updated
  }

  /** The screen's rotation, as read over MDC or by the app. */
  setRotation(id: string, rotation: Rotation): void {
    this.db.update(panels).set({ rotation }).where(eq(panels.id, id)).run()
    this.changed(id)
  }

  /** The MAC, as read over MDC: Wake-on-LAN needs it. */
  setMac(id: string, mac: string): void {
    this.db.update(panels).set({ mac }).where(eq(panels.id, id)).run()
    this.changed(id)
  }

  remove(id: string): boolean {
    const removed = this.db.delete(panels).where(eq(panels.id, id)).run().changes > 0
    if (removed) this.changed(id, true)
    return removed
  }
}

export function view(panel: Panel): PanelView {
  const { pin, ...rest } = panel
  return { ...rest, pinSet: Boolean(pin) }
}

/** A panel as stored, its options read leniently (one since removed, or no longer possible, is dropped). */
const read = (row: Panel): Panel => ({ ...row, options: readPanelOptions(row.options) })

function clean(input: PanelInput, old: Panel | null): Pick<Panel, 'name' | 'host' | 'pin' | 'options'> {
  const name = input.name.trim()
  if (!name) throw new PanelError('the panel needs a name')
  return {
    name,
    host: cleanHost(input.host),
    pin: input.pin === undefined ? (old?.pin ?? null) : cleanPin(input.pin),
    options: input.options === undefined ? (old?.options ?? {}) : cleanOptions(input.options),
  }
}

/** A bare address: "http://192.168.1.50/" is taken as 192.168.1.50. */
export function cleanHost(value: string): string {
  const host = value.trim().split('://').at(-1)!.split('/')[0]!
  if (!host) throw new PanelError('the panel needs an address')
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new PanelError(`invalid panel address ${JSON.stringify(value)}`)
  return host
}

export function cleanPin(value: string | null): string | null {
  const pin = (value ?? '').trim()
  if (/\s/.test(pin) || pin.length > 32) throw new PanelError('invalid PIN')
  return pin || null
}

/** The panel's render options: only those of level `panel`, each possible. */
export function cleanOptions(options: unknown): RenderOptions {
  const checked = panelOptionsSchema.safeParse(options)
  if (checked.success) return checked.data
  const issue = checked.error.issues[0]!
  throw new PanelError(`options.${issue.path.join('.')}: ${issue.message}`)
}

/** Short, URL-safe and lower case: it is part of the URL the panel's launcher is given. */
function newId(): string {
  return randomBytes(5).toString('hex')
}
