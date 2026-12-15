import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { panels } from '../../src/lib/schema.js'
import { setup, URL_ } from '../helpers/panel-app.js'
import { at } from '../helpers/time.js'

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
      apps: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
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

  it('gives up after the burst', async () => {
    let sent = 0
    const other = createContext({
      dataDir: ctx.dataDir,
      dbPath: ':memory:',
      env: { PUBLIC_URL: URL_ },
      apps: { log: () => {}, wake: async () => void sent++, timings: { wake: { everyMs: 5, burstMs: 40 } } },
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
      apps: { log: () => {}, wake: async (mac, host) => void sent.push(`${mac}@${host}`), timings: { wake: { everyMs: 5, burstMs: 1000 } } },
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
      apps: { log: () => {}, wake: async () => { throw new Error('no network') } },
    })
    const added = other.panels.add({ name: 'P', host: '10.0.0.9' })
    other.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
    await expect(other.wol.wakeNow(other.panels.get(added.id)!)).rejects.toThrow(/Wake-on-LAN failed/)
  })
})
