import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { F } from '../../src/lib/panel-app/battery/model.js'
import { toReport } from '../../src/lib/panel-app/protocol/report.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { panels } from '../../src/lib/schema.js'
import { toIso } from '../../src/lib/time.js'
import { BATTERY, setup, URL_ } from '../helpers/panel-app.js'
import { at } from '../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
beforeEach(() => ({ ctx, panel, cleanup } = setup()))
afterEach(() => cleanup())

describe('the battery estimate', () => {
  it('follows the wakes, sleeps and pictures, and learns from the readings on battery', () => {
    expect(ctx.status.of(panel).battery).toBeNull() // no level read yet
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    const evening = at('2026-10-28T20:00')
    expect(ctx.conversation.answer(panel, { ...BATTERY, battery: 80 }, evening).action).toBe('sleep')
    expect(ctx.battery.record(panel.id).activity).toMatchObject({ mode: 'standby' })

    // Asleep in the network: the level goes down by the hours since the reading.
    const night = ctx.status.of(panel, at('2026-10-29T04:00')).battery!
    expect(night).toMatchObject({ readLevel: 80, readAt: toIso(evening) })
    expect(night.level!).toBeLessThan(80)
    expect(night.days).toBeCloseTo(night.level! / night.perDay, 1)
    expect(night.day.lines[0]!.kind).toBe('standby')

    // The morning's wake: a wake, a picture drawn, a second reading of the run.
    const morning = at('2026-10-29T07:00')
    const answer = ctx.conversation.answer(panel, { ...BATTERY, battery: 70 }, morning)
    ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: answer.file_id }), morning)
    const rec = ctx.battery.record(panel.id)
    expect(rec.runs).toHaveLength(1)
    expect(rec.runs[0]!.map(([, level]) => level)).toEqual([80, 70])
    expect(rec.activity.totals[F.standbyH]).toBeCloseTo(11)
    expect(rec.activity.totals[F.wakes]).toBe(1)
    expect(rec.activity.totals[F.changes]).toBe(1)
    expect(ctx.status.of(panel, morning).battery).toMatchObject({ readings: 2, level: null, days: expect.any(Number) })

    // On the charger the run ends: days left are not said, a full battery's are.
    ctx.conversation.answer(panel, { reason: 'poll', charging: true, battery: 75 }, at('2026-10-29T12:00'))
    expect(ctx.battery.record(panel.id).open).toBe(false)
    expect(ctx.status.of(panel, at('2026-10-29T12:00')).battery).toMatchObject({ days: null, fullDays: expect.any(Number) })
  })

  it('counts the wakes over the network for a changed scheduler, not the ones for a missed alarm', async () => {
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: () => {}, wake: async () => {}, timings: { wake: { everyMs: 5, burstMs: 20 } } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
    const p = other.panels.get(added.id)!
    other.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    other.conversation.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(await other.wol.wakeForChange(p, 'its alarm', { extra: false })).toBe(true)
    expect(other.battery.record(p.id).activity.sent).toEqual([])
    expect(await other.wol.wakeForChange(p, 'a test')).toBe(true)
    expect(other.battery.record(p.id).activity.sent).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 40))
  })
})
