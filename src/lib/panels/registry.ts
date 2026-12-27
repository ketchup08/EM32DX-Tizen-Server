import { randomBytes } from 'node:crypto'
import { asc, eq, sql } from 'drizzle-orm'
import type { PanelInput, PanelView } from '../api-schemas.js'
import type { Db } from '../db.js'
import type { Rotation } from '../rotation.js'
import { nowIso } from '../time.js'
import { panelOptionsSchema, readPanelOptions, type RenderOptions } from '../panel-app/render/index.js'
import { defaultScheduler } from '../panel-app/scheduler/model.js'
import { SchedulerRepo } from '../panel-app/store/scheduler-repo.js'
import { panels, panelNameAliases, panelState } from '../schema.js'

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

  /**
   * The panel called this (ignoring case), or null. A live name wins over an
   * older one; a panel's older names are the aliases kept when it was renamed.
   */
  getByName(name: string): Panel | null {
    const trimmed = name.trim()
    if (!trimmed) return null
    const live = this.db.select().from(panels).where(sql`${panels.name} = ${trimmed} COLLATE NOCASE`).get()
    if (live) return read(live)
    const alias = this.db
      .select({ panelId: panelNameAliases.panelId })
      .from(panelNameAliases)
      .where(sql`${panelNameAliases.name} = ${trimmed} COLLATE NOCASE`)
      .orderBy(asc(panelNameAliases.id))
      .get()
    return alias ? this.get(alias.panelId) : null
  }

  /** A panel by its id or by its name (an older name included); the id wins when both match. */
  resolve(ref: string): Panel | null {
    const trimmed = ref.trim()
    if (!trimmed) return null
    return this.get(trimmed) ?? this.getByName(trimmed)
  }

  /** Refuses a name another panel uses, live or kept as its older name. */
  private assertNameAvailable(name: string, exceptPanelId: string | null): void {
    const taken = this.db.select({ id: panels.id }).from(panels).where(sql`${panels.name} = ${name} COLLATE NOCASE`).all()
    const live = taken.find((row) => row.id !== exceptPanelId)
    if (live) throw new PanelError(`a panel is already named "${name}"`)
    const alias = this.db
      .select({ panelId: panelNameAliases.panelId })
      .from(panelNameAliases)
      .where(sql`${panelNameAliases.name} = ${name} COLLATE NOCASE`)
      .all()
    const kept = alias.find((row) => row.panelId !== exceptPanelId)
    if (kept) {
      const owner = this.get(kept.panelId)
      throw new PanelError(`"${name}" is kept as an older name of another panel${owner ? ` ("${owner.name}")` : ''}`)
    }
  }

  add(input: PanelInput): Panel {
    const panel: Panel = { id: newId(), createdAt: nowIso(), mac: null, rotation: null, ...clean(input, null) }
    this.assertNameAvailable(panel.name, null)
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
    const changes = clean(input, old)
    const renamed = changes.name !== old.name
    if (renamed) this.assertNameAvailable(changes.name, id)
    const updated = read(
      this.db.transaction((tx) => {
        if (renamed) {
          // The old name stays resolvable for devices and links built on it.
          tx.insert(panelNameAliases)
            .values({ panelId: id, name: old.name, createdAt: nowIso() })
            .onConflictDoNothing()
            .run()
        }
        return tx.update(panels).set(changes).where(eq(panels.id, id)).returning().get()!
      }),
    )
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
