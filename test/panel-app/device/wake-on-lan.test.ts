import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../../src/lib/context.js'
import { PanelEvents } from '../../../src/lib/panel-app/events.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'
import { WakeOnLan, type WakeWatch } from '../../../src/lib/panel-app/device/wake-on-lan.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { panels } from '../../../src/lib/schema.js'
import { setup, URL_ } from '../../helpers/panel-app.js'
import { FakeClock } from '../../helpers/fake-clock.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let cleanup: () => void
beforeEach(() => ({ ctx, cleanup } = setup()))
afterEach(() => cleanup())

describe('waking for a change', () => {
  it('sends magic packets until the app asks, only to a panel asleep in Wi-Fi standby', async () => {
    const sent: string[] = []
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = other.panels.get(added.id)!
    // Awake: nothing to wake.
    expect(await other.wol.wakeForChange(p, 'a test')).toBe(false)
    other.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    other.conversation.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(other.states.get(p.id)).toMatchObject({ asleep: true, standby: true })

    expect(await other.wol.wakeForChange(p, 'a test')).toBe(true)
    await new Promise((r) => setTimeout(r, 40))
    expect(other.wol.waking(p.id)).toBe(true)
    const before = sent.length
    expect(before).toBeGreaterThan(2) // a burst, not one packet
    expect(sent[0]).toBe('28:07:08:EF:18:C5@10.0.0.9')
    // The app asks: the burst ends.
    other.conversation.answer(p, { reason: 'resume', charging: false, battery: 80 })
    await new Promise((r) => setTimeout(r, 30))
    expect(other.wol.waking(p.id)).toBe(false)
    const after = sent.length
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.length).toBe(after)

    // In deep sleep it is out of reach: nothing is sent.
    other.schedulers.replace(p.id, { standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    other.conversation.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(await other.wol.wakeForChange(p, 'a test')).toBe(false)
  })

  it('wakes the panel when its scheduler is edited (schedulerChanged)', async () => {
    const sent: string[] = []
    const logged: string[] = []
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: (_, m) => void logged.push(m), wake: async (mac) => void sent.push(mac), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = other.panels.get(added.id)!
    other.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    other.conversation.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    expect(other.wol.waking(p.id)).toBe(false)

    other.schedulers.add(p.id, { type: 'wake', cron: '0 8 * * *' })
    expect(other.wol.waking(p.id)).toBe(true) // already when the edit returns: the route's answer shows it
    await new Promise((r) => setTimeout(r, 30))
    expect(sent.length).toBeGreaterThan(0)
    expect(logged).toContain('woken for a new scheduler entry')
    other.conversation.answer(p, { reason: 'resume', charging: false, battery: 80 })
    await new Promise((r) => setTimeout(r, 30))
    expect(other.wol.waking(p.id)).toBe(false)
  })

  it('gives up after the burst', async () => {
    let sent = 0
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: () => {}, wake: async () => void sent++, timings: { wake: { everyMs: 5, burstMs: 40 } } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = other.panels.get(added.id)!
    other.schedulers.replace(p.id, { standby: 'wifi', entries: [{ type: 'wake', cron: '0 7 * * *' }] })
    other.conversation.answer(p, { reason: 'wake', charging: false, battery: 80 }, at('2026-10-28T12:00'))
    await other.wol.wakeForChange(p, 'a test')
    await new Promise((r) => setTimeout(r, 120))
    expect(other.wol.waking(p.id)).toBe(false)
    const total = sent
    await new Promise((r) => setTimeout(r, 30))
    expect(sent).toBe(total)
  })
})

describe('waking on request', () => {
  it('sends magic packets until the app asks, whatever the panel was thought to do; needs the MAC', async () => {
    const sent: string[] = []
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    await expect(other.wol.wakeNow(added)).rejects.toThrow(/MAC/)
    expect(sent).toEqual([])

    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run() // read over MDC at install
    const p = other.panels.get(added.id)!
    await other.wol.wakeNow(p) // not known to be asleep: woken all the same
    await new Promise((r) => setTimeout(r, 40))
    expect(sent.length).toBeGreaterThan(2)
    expect(sent[0]).toBe('28:07:08:EF:18:C5@10.0.0.9')
    other.conversation.answer(p, { reason: 'resume', charging: false, battery: 80 })
    await new Promise((r) => setTimeout(r, 30))
    expect(other.wol.waking(p.id)).toBe(false)
  })

  it('fails when no magic packet went out', async () => {
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      app: { log: () => {}, wake: async () => { throw new Error('no network') } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
    await expect(other.wol.wakeNow(other.panels.get(added.id)!)).rejects.toThrow(/Wake-on-LAN failed/)
  })
})

describe('the burst', () => {
  const MAC = '28:07:08:EF:18:C5'
  const P = { id: 'p', host: '10.0.0.9' } as Panel
  const { everyMs, burstMs } = TIMINGS.wake

  /** A WakeOnLan on a fake clock, counting the packets; `fail`: the network refuses them. */
  function bursts({ fail = false } = {}) {
    const clock = new FakeClock(at('2026-10-28T12:00'))
    const sent: number[] = []
    const logs: string[] = []
    const send = async () => {
      if (fail) throw new Error('no network')
      sent.push(clock.now())
    }
    const watch = {} as WakeWatch // burst() asks nothing of the app
    const wol = new WakeOnLan(send, watch, clock, TIMINGS.wake, (_, m) => void logs.push(m), new PanelEvents())
    return { wol, clock, sent, logs }
  }

  it('sends at once, then every second until the condition holds', async () => {
    const { wol, clock, sent } = bursts()
    let asked = false
    expect(await wol.burst(P, MAC, { what: 'a test', until: () => asked }).started).toBe(true)
    expect(sent).toHaveLength(1)
    await clock.advance(3 * everyMs)
    expect(sent).toHaveLength(4)
    expect(wol.waking('p')).toBe(true)
    asked = true
    await clock.advance(5 * everyMs)
    expect(sent).toHaveLength(4)
    expect(wol.waking('p')).toBe(false)
    expect(clock.pending).toBe(0)
  })

  it('gives up after its time', async () => {
    const { wol, clock, sent, logs } = bursts()
    await wol.burst(P, MAC, { what: 'a test', until: () => false, forMs: 5 * everyMs }).started
    await clock.advance(burstMs)
    expect(sent).toHaveLength(5)
    expect(logs.at(-1)).toBe('no answer to 5 s of magic packets')
    expect(wol.waking('p')).toBe(false)
  })

  it('is replaced by a new one for the same panel, and stops when cancelled', async () => {
    const { wol, clock, sent } = bursts()
    await wol.burst(P, MAC, { what: 'one', until: () => false }).started
    const second = wol.burst(P, MAC, { what: 'two', until: () => false })
    await second.started
    await clock.advance(2 * everyMs)
    expect(sent).toHaveLength(4) // two first packets, then the second burst's two
    second.cancel()
    await clock.advance(5 * everyMs)
    expect(sent).toHaveLength(4)
    expect(wol.waking('p')).toBe(false)
    expect(clock.pending).toBe(0)
  })

  it('waits first when asked to, and sends nothing when no longer wanted then', async () => {
    const { wol, clock, sent } = bursts()
    let wanted = true
    expect(await wol.burst(P, MAC, { what: 'a test', until: () => false, delayMs: 30_000, stillWanted: () => wanted }).started).toBe(true)
    await clock.advance(29_000)
    expect(sent).toEqual([])
    expect(wol.waking('p')).toBe(true)
    await clock.advance(1_000)
    expect(sent).toEqual([clock.now()])

    await wol.burst(P, MAC, { what: 'a test', until: () => false, delayMs: 30_000, stillWanted: () => wanted }).started
    wanted = false
    await clock.advance(30_000)
    expect(sent).toHaveLength(1) // the second one sent nothing
    expect(wol.waking('p')).toBe(false)
  })

  it('ends at once when the first packet fails', async () => {
    const { wol, logs } = bursts({ fail: true })
    expect(await wol.burst(P, MAC, { what: 'a test', until: () => false }).started).toBe(false)
    expect(logs).toEqual(['Wake-on-LAN failed: no network'])
    expect(wol.waking('p')).toBe(false)
  })

})
