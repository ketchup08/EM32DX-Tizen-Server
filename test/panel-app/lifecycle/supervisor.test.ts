import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../../src/lib/context.js'
import type { AppState } from '../../../src/lib/api-schemas.js'
import { Supervisor } from '../../../src/lib/panel-app/lifecycle/supervisor.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { panels } from '../../../src/lib/schema.js'
import { tempDir, testCertificates } from '../../helpers/certs.js'
import { type FakePanel, reply, startFakePanel } from '../../helpers/fake-panel.js'

const URL_ = 'http://10.0.0.2:37291'
const MIN = 60_000

let fake: FakePanel | null
let ctx: Context
let panel: Panel
let supervisor: Supervisor
let logs: string[]
let woken: number
let cleanup: () => void

/** The commands the fake panel got, as hex: C7 81 is the content source, C7 82 the launcher's URL. */
const sent = () => (fake?.received ?? []).map((c) => `${c.command.toString(16)} ${c.data.subarray(0, 1).toString('hex')}${c.data.length > 1 && c.data[0] === 0x81 ? c.data.subarray(1).toString('hex') : ''}`)
const START = ['c7 81', 'c7 82', 'c7 8101']

/** A panel the app was installed on, talking MDC to a fake panel (or to none: `answers` false). */
async function setup({ answers = true } = {}) {
  fake = answers ? await startFakePanel({ handle: ({ command, data }) => reply(command, data[0] === 0x81 && data.length === 1 ? [0x81, 0x01] : []) }) : null
  // Nothing listens on a port of a closed fake panel: the panel "does not answer".
  const port = fake?.port ?? (await startFakePanel().then(async (f) => (await f.close(), f.port)))
  const tmp = tempDir()
  cleanup = tmp.cleanup
  logs = []
  woken = 0
  const log = (_: string, message: string) => void logs.push(message)
  ctx = createContext({
    dataDir: tmp.dir,
    dbPath: ':memory:',
    env: { PUBLIC_URL: URL_ },
    app: {
      mdc: { port, commandIntervalMs: 0, timeoutMs: 1000 },
      log,
      wake: async () => void woken++,
      timings: { wake: { everyMs: 5, burstMs: 30 }, mdc: { retryMs: 5, wakeWindowMs: 30 } },
    },
  })
  ctx.certs.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true })
  const added = ctx.panels.add({ name: 'P', host: '127.0.0.1', pin: '0000' })
  ctx.db.update(panels).set({ mac: '28:07:08:EF:18:C5' }).run()
  panel = ctx.panels.get(added.id)!
  ctx.packages.ensure(panel)
  supervisor = new Supervisor(ctx.panels, ctx, { log })
}

/** The app's state as a test needs it, times relative to now. */
function given(change: Partial<AppState>, ago: { seen?: number; installed?: number } = {}) {
  const now = Date.now()
  ctx.states.update(panel.id, (s) => {
    s.active = true
    s.installedAt = iso(now - (ago.installed ?? 60 * MIN))
    s.seenAt = iso(now - (ago.seen ?? 60 * MIN))
    Object.assign(s, change)
  })
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
const tick = (offset = 0) => supervisor.tick(Date.now() + offset)

beforeEach(() => {
  fake = null
})
afterEach(async () => {
  await fake?.close()
  cleanup()
})

describe('an app awake', () => {
  it('is started over MDC once silent for SILENT_AFTER, not before', async () => {
    await setup()
    given({ asleep: false }, { seen: TIMINGS.supervisor.silentAfterMs - 10_000 })
    await tick()
    expect(sent()).toEqual([])
    given({ asleep: false }, { seen: TIMINGS.supervisor.silentAfterMs + 10_000 })
    await tick()
    expect(sent()).toEqual(START)
    expect(ctx.states.runtime(panel.id).unanswered).toBe(1)
    // Not again within KICK_EVERY.
    await tick()
    expect(sent()).toEqual(START)
  })

  it('is asleep by itself with the Wi-Fi off when silent and the panel does not answer', async () => {
    await setup({ answers: false })
    const spare = iso(Date.now() + 20 * MIN)
    given({ asleep: false, charging: true, wakes: [iso(Date.now() - 40 * MIN), spare] }, { seen: 5 * MIN })
    await tick()
    expect(ctx.states.get(panel.id)).toMatchObject({ asleep: true, standby: false, wakes: [spare], wakeAt: spare, sleptAt: null })
    expect(woken).toBe(0) // no Wake-on-LAN for a panel with the Wi-Fi off
    expect(ctx.battery.record(panel.id).activity).toMatchObject({ mode: 'deep' }) // for the battery estimate (panelModeChanged)
  })
})

describe('after an alarm', () => {
  it('starts an app that did not ask KICK_AFTER after it', async () => {
    await setup()
    const alarm = Date.now() - 30_000
    given({ asleep: true, standby: false, wakes: [iso(alarm)], sleptAt: iso(alarm - 8 * 60 * MIN) })
    await tick()
    expect(sent()).toEqual([])
    await tick(TIMINGS.supervisor.startAfterAlarmMs)
    expect(sent()).toEqual(START)
  })

  it('leaves an app alone that was heard from since it went down', async () => {
    await setup()
    const alarm = Date.now() - 5 * MIN
    given({ asleep: true, standby: false, wakes: [iso(alarm)], sleptAt: iso(alarm - 8 * 60 * MIN) })
    ctx.conversation.report(panel.id, toReport({ event: 'sleep', launch: { ok: true, set: ['07:04:18'] } }), alarm - 8 * 60 * MIN)
    ctx.conversation.report(panel.id, toReport({ event: 'launch', boot: { ok: true, value: 1 } }), alarm + 20_000)
    await tick()
    expect(sent()).toEqual([])
  })

  it('wakes a panel in Wi-Fi standby over the network when it did not wake at its alarm, once', async () => {
    await setup({ answers: false })
    const alarm = Date.now() - 2 * MIN
    given({ asleep: true, standby: true, wakes: [iso(alarm)], sleptAt: iso(alarm - 60 * MIN) })
    await tick()
    await new Promise((r) => setTimeout(r, 50))
    expect(woken).toBeGreaterThan(0)
    expect(logs.some((l) => l.includes('did not wake at its alarm'))).toBe(true)
    const after = woken
    await tick(TIMINGS.supervisor.startAfterAlarmMs * 3)
    await new Promise((r) => setTimeout(r, 50))
    expect(woken).toBe(after)
  })

  it('installs the app afresh after two starts without an answer', async () => {
    await setup()
    const before = ctx.packages.info(panel.id)!.version
    given({ asleep: false }, { seen: 10 * MIN })
    // Two starts that went out ten minutes ago, unanswered.
    for (let i = 0; i < 2; i++) ctx.states.runtime(panel.id).startSent(Date.now() - 10 * MIN)
    await tick()
    expect(ctx.packages.info(panel.id)!.version).not.toBe(before)
    expect(ctx.states.runtime(panel.id)).toMatchObject({ unanswered: 0, reinstallPending: true })
    expect(sent()).toEqual(['c7 82', 'c7 8101'])
  })
})

describe('the launcher asking', () => {
  it('has the app started after the alarm it boots for, unless Tizen starts it itself', async () => {
    await setup()
    const alarm = Date.now() + 60_000 // rings early: the launcher asks before the alarm's time
    given({ asleep: true, standby: false, wakes: [iso(alarm)], sleptAt: iso(alarm - 8 * 60 * MIN) })
    ctx.conversation.report(panel.id, toReport({ event: 'sleep', launch: { ok: true, set: ['07:04:18'] } }), alarm - 8 * 60 * MIN)
    await supervisor.launcherAsked(panel)
    expect(sent()).toEqual([]) // its Tizen alarm starts it

    // The sleep set no Tizen alarm this time.
    ctx.conversation.report(panel.id, toReport({ event: 'sleep', launch: { ok: true, set: [] } }), alarm - 8 * 60 * MIN)
    await supervisor.launcherAsked(panel)
    expect(sent()).toEqual(START)
  })

  it('does not start the app again right after an install', async () => {
    await setup()
    given({ asleep: false }, { seen: 10 * MIN })
    await ctx.installer.install(panel)
    const installed = sent().length
    await supervisor.launcherAsked(panel)
    expect(sent().length).toBe(installed)
  })

  it('does not start the app again when it asks after a start for the button (the start made it ask)', async () => {
    await setup()
    const now = Date.now()
    given({ asleep: true, standby: false, sleptAt: iso(now - 30 * MIN), wakes: [iso(now + 8 * 60 * MIN)] })
    await tick()
    expect(sent()).toEqual(START)
    await supervisor.launcherAsked(panel)
    expect(sent()).toEqual(START)
    expect(ctx.states.runtime(panel.id).unanswered).toBe(1)
  })
})

describe('going down', () => {
  it('sends nothing while the panel goes to sleep: no start, and Wake-on-LAN waits until it is down', async () => {
    await setup()
    // Told to sleep a minute ago in Wi-Fi standby, with a change waiting.
    given({ asleep: true, standby: true, wakes: [iso(Date.now() + 60 * MIN)], sleptAt: iso(Date.now() - MIN) })
    await tick()
    expect(sent()).toEqual([])
    expect(await ctx.wol.wakeForChange(panel, 'a test')).toBe(true)
    expect(woken).toBe(0)
    expect(ctx.wol.waking(panel.id)).toBe(true)
    expect(ctx.states.msUntilSurelyDown(panel.id, ctx.clock.now())).toBeGreaterThan(MIN)
  })
})

describe('MDC sessions', () => {
  it('never overlap with the same panel', async () => {
    await setup()
    given({ asleep: false })
    const read = () => ctx.device.session(panel, (mdc) => mdc.rotation())
    await Promise.all([read(), read(), ctx.installer.install(panel)])
    expect(fake!.maxConcurrentSessions).toBe(1)
  })

  it('wake a panel that does not answer and try again until it does, for the waking window', async () => {
    await setup({ answers: false })
    await expect(ctx.device.session(panel, (mdc) => mdc.rotation())).rejects.toThrow()
    expect(woken).toBeGreaterThan(0)
  })
})
