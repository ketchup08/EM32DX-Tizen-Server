import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { setup, PNG, TEST_PICTURE, fresh, image as imageEntry, picture, wake as wakeEntry, type AppTest } from '../helpers/panel-app.js'
import { at } from '../helpers/time.js'
import { panelState } from '../../src/lib/schema.js'
import type { Context } from '../../src/lib/context.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { HelloSchema } from '../../src/lib/panel-app/protocol/hello.js'
import { Panel as AppPanel, FakeXHR, type Answer } from './harness.js'
import { CODE_VERSION } from '../../src/lib/panel-app/package/packages.js'

/*
 * End-to-end choreography: the real server conversation answers the real
 * panel-app (panel-app/app.js) in a VM, and the five Frame hardenings are
 * walked as one loop each:
 *
 *   (a) a sleep plan arms the panel's alarms before the draw, and a panel
 *       drop in that window (the app dies, the panel keeps its alarms) leaves
 *       them set;
 *   (b) an old-plan alarm due within 15 min makes the server answer stay with
 *       park_ms = now + 12 h, the app stays up through the minute, the panel's
 *       own refresh is parked, and nothing redraws while it holds;
 *   (c) a planned alarm within a minute of Samsung's refresh minute is snapped
 *       onto it: one alarm, no stay, no second draw;
 *   (d) a lost wake alarm leaves the spare for the change after the next, and
 *       that spare brings the frame back the next day;
 *   (e) the sleep answer writes the current set_ms/refresh_ms in the one
 *       transaction and does not clobber them with an older copy.
 */

const HOUR = 3600 * 1000
const DAY = 24 * HOUR

let ctx: Context
let panel: Panel
let app: AppPanel
let cleanup: () => void = () => {}
const answers: Answer[] = []

/** The app's questions go to the real conversation; every answer is logged. */
function wireToServer(): (url: string) => Answer {
  return (url) => {
    const u = new URL(url)
    const hello = HelloSchema.parse(Object.fromEntries(u.searchParams))
    const answer = ctx.conversation.answer(panel, hello, Number(u.searchParams.get('now') ?? Date.now()))
    answers.push(answer)
    return answer
  }
}

function startApp(now: number, screen: { file_id: string; build: string; orientation: string } | null = null): AppPanel {
  app = new AppPanel({ now, screen, wire: wireToServer(), code: CODE_VERSION })
  app.run()
  return app
}

/** The last answer of this kind since the answers were last cleared. */
function last(action: Answer['action']): Answer | undefined {
  for (let i = answers.length - 1; i >= 0; i--) if (answers[i]!.action === action) return answers[i]!
  return undefined
}

function scheduler(entries: any[], pictures: any[] = [TEST_PICTURE], standby: 'wifi' | 'deep' = 'wifi') {
  ctx.schedulers.replace(panel.id, { standby, entries }, pictures)
}

/** The app's XHR order: the sets and downloads, in the order they happened. */
function order(): string[] {
  return (FakeXHR as any).order as string[]
}

function downloads(): string[] {
  return (FakeXHR as any).imageDownloads as string[]
}

beforeEach(() => {
  vi.useFakeTimers()
  const env: AppTest = setup({ download: () => Promise.resolve(PNG) })
  ctx = env.ctx
  panel = env.panel
  cleanup = env.cleanup
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  answers.length = 0
})

describe('alarm-scheduling choreography, server and app together', () => {
  it('(a) arms a sleep plan before the draw, and a panel drop in that window leaves the alarms set', () => {
    const now = at('2026-12-21T20:00')
    vi.setSystemTime(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])

    startApp(now)
    const wake = now + 3 * HOUR
    const backup = wake + DAY

    // The wake and the spare for the change after the next were set before the
    // picture was downloaded (45ddec): the panel has them before the draw.
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(wake)
    const firstSet = app.ep.sets[0]!
    expect(firstSet.ms).toBe(wake)
    expect(app.ep.sets.some((s) => s.ms === backup)).toBe(true)
    expect(order()[0]).toBe('set:' + wake)
    expect(order().findIndex((o) => o.startsWith('download:'))).toBeGreaterThan(0)
    const wakeRecord = app.alarms().find((a: any) => a.ms === wake)
    expect(wakeRecord).toBeTruthy()
    expect(wakeRecord.set_ms).toBe(wake)
    expect(wakeRecord.id).toBe(firstSet.id)

    // The panel drops (the app dies) in the window before the sleep: the app's
    // storage goes, the panel's hardware does not. The alarms it was given are
    // still on the panel, so the drop cannot lose them.
    const originalWakeId = firstSet.id
    const restarted = new AppPanel({ now, screen: null, wire: wireToServer(), ep: app.ep, store: new Map(), code: CODE_VERSION })
    restarted.run()
    expect(app.ep.known.get(originalWakeId)).toBe(wake) // still set after the app died
    expect(restarted.alarms().some((a: any) => a.ms === wake)).toBe(true) // and it re-armed/recorded them
  })

  it('(b) holds up past an old-plan alarm inside 15 min, parks the refresh 12 h out, and the server sleeps on the new plan after it', () => {
    const now = at('2026-12-21T20:00')
    vi.setSystemTime(now)
    // The old plan wakes at 20:10; the app has it set and the refresh on it.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('10 20 * * *')])
    startApp(now)
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(now + 10 * 60 * 1000)

    // A plan change while the app is still up: the new wake is 23:00, but the
    // panel still carries the old 20:10 and refreshes at that minute.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])
    app.window.FrameApp.ask('poll')
    const hold = last('stay')!
    expect(hold.action).toBe('stay')
    expect(hold.wake_ms).toBe(now + 3 * HOUR)
    expect(hold.park_ms).toBe(Date.now() + 12 * HOUR)
    expect(hold.refresh_ms).toBe(Date.now() + 12 * HOUR)

    // The app stayed up through the minute the old alarm is due (30 s past it
    // is still the hold), parked the panel's refresh 12 h out, and did not
    // redraw the picture while it held.
    vi.setSystemTime(now + 10 * 60 * 1000 + 30 * 1000)
    answers.length = 0
    app.window.FrameApp.ask('poll')
    const stillHolding = last('stay')!
    expect(stillHolding.park_ms).toBe(now + 10 * 60 * 1000 + 30 * 1000 + 12 * HOUR)
    expect(app.reports().some((r) => r.event === 'sleep')).toBe(false)
    expect(app.ep.refreshSets.at(-1)).toEqual({ hour: new Date(stillHolding.park_ms).getHours(), minute: new Date(stillHolding.park_ms).getMinutes() })
    expect(app.ep.refreshSets.every((r) => !(r.hour === 20 && r.minute === 10))).toBe(true) // never the old refresh minute
    const downloadsWhileHolding = downloads().length
    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(downloads().length).toBe(downloadsWhileHolding) // nothing redrew

    // Past the one-minute past window the server sleeps on the new plan; the
    // app has stayed up through the minute (no sleep report while it held) and
    // only then is told to sleep.
    vi.setSystemTime(now + 12 * 60 * 1000)
    answers.length = 0
    app.window.FrameApp.ask('poll')
    expect(last('sleep')!.wake_ms).toBe(now + 3 * HOUR)
  })

  it('(c) snaps a planned alarm within a minute of the refresh minute onto it, with no stay and one draw', () => {
    const now = at('2026-12-21T20:00')
    vi.setSystemTime(now)
    // A first sleep to put the panel's refresh in the state (as the last deep
    // sleep left it: a panel-clock alarm can carry seconds).
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 21 * * *')])
    startApp(now)
    expect(answers[0]!.action).toBe('sleep')

    // The refresh the state holds is 12:00:30 tomorrow (30 s off the plan's
    // 12:01:00); the new plan wakes at 12:01:00 and the snap moves it onto
    // the refresh minute, 12:00:00.
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(12, 0, 30, 0)
    const refresh = tomorrow.getTime()
    const refreshMinute = new Date(refresh)
    refreshMinute.setSeconds(0, 0)
    const snapped = refreshMinute.getTime()
    ctx.db.update(panelState).set({ refreshMs: refresh, setMs: [] }).run()
    const plan = new Date(now)
    plan.setDate(plan.getDate() + 1)
    plan.setHours(12, 1, 0, 0)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('1 12 * * *')])

    answers.length = 0
    app.window.FrameApp.ask('poll')
    const answer = answers[0]!
    expect(answer.action).toBe('sleep') // no stay
    expect(answer.wake_ms).toBe(snapped) // snapped onto the refresh minute
    expect(answer.refresh_ms).toBe(snapped)
    expect(answer.park_ms).toBeNull()
    // One alarm, at the refresh: not the plan's 12:01:00 as well.
    expect(app.ep.sets.some((s) => s.ms === snapped)).toBe(true)
    expect(app.ep.sets.some((s) => s.ms === plan.getTime())).toBe(false)
    expect(app.ep.sleeps).toBe(0) // no hold put it to sleep
  })

  it('(d) a lost wake alarm leaves the spare for the change after the next, and that spare brings the frame back the next day', async () => {
    const now = at('2026-12-21T20:00')
    vi.setSystemTime(now)
    // One nightly picture: the app sleeps at 23:00 on the alarm, and the
    // next-day spare is the same time a day later.
    const night = await picture(4, 4, '#00f')
    scheduler([fresh('0 23 * * *', 0)], [{ data: night, title: 'night' }])
    startApp(now)
    const wake = now + 3 * HOUR
    const backup = wake + DAY
    expect(answers[0]!.wake_ms).toBe(wake)
    expect(app.ep.sets.some((s) => s.ms === backup)).toBe(true)

    // The panel was supposed to ring at 23:00 but lost that alarm; the
    // next-day spare for the change after the next is still set.
    const wakeSet = app.ep.sets.find((s) => s.ms === wake)!
    app.ep.known.delete(wakeSet.id)
    expect(app.ep.known.has(wakeSet.id)).toBe(false)

    // The next day, just before the spare: the lost alarm did not wake the
    // frame, so there has been no question since the first plan.
    vi.setSystemTime(backup - 60 * 1000)
    expect(answers).toHaveLength(1)
    expect(downloads()).toHaveLength(1)
    // The spare rings and the panel wakes; the app comes up and asks, and the
    // night's schedule is live again (the next wake a day on).
    vi.setSystemTime(backup)
    app.window.FrameApp.ask('wake')
    const answer = answers[answers.length - 1]!
    expect(answer.action).toBe('sleep')
    expect(answer.wake_ms).toBe(backup + DAY)
    expect(app.ep.sets.some((s) => s.ms === backup + DAY)).toBe(true)
  })

  it('(e) the sleep answer does not clobber panel state: set_ms/refresh_ms survive the one commit', () => {
    const now = at('2026-12-21T20:00')
    vi.setSystemTime(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 21 * * *')])
    startApp(now)
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(now + HOUR)

    // An older plan's alarms (and its refresh) are in the committed state.
    ctx.db.update(panelState).set({ setMs: [now - 2 * HOUR], refreshMs: now - 2 * HOUR }).run()

    // A new plan: the answer replaces them with the current plan's, in one
    // commit, not with the older copy.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])
    const save = vi.spyOn(ctx.states, 'save')
    answers.length = 0
    app.window.FrameApp.ask('poll')
    expect(save).toHaveBeenCalledTimes(1) // the single transaction
    const answer = answers[0]!
    expect(answer.action).toBe('sleep')
    expect(answer.wake_ms).toBe(now + 3 * HOUR)
    const saved = ctx.db.select().from(panelState).where(eq(panelState.panelId, panel.id)).get()!
    expect(saved.setMs).toEqual([now + 3 * HOUR])
    expect(saved.refreshMs).toBe(now + 3 * HOUR) // the refresh rode on the alarm, not the old one
    // The app's own read-back records (set_ms/id per alarm) are untouched by
    // the server's answer: it never writes the app's storage.
    expect(app.alarms().some((a: any) => a.ms === now + HOUR && a.set_ms === now + HOUR && a.id)).toBe(true)
    save.mockRestore()
  })
})