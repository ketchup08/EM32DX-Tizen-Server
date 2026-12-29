import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { setup, PNG, TEST_PICTURE, fresh, image as imageEntry, picture, wake as wakeEntry, type AppTest } from '../helpers/panel-app.js'
import { at } from '../helpers/time.js'
import { FakeClock } from '../helpers/fake-clock.js'
import { PanelPage } from '../helpers/panel-page.js'
import { panelState } from '../../src/lib/schema.js'
import { TIMINGS } from '../../src/lib/panel-app/timings.js'
import type { Context } from '../../src/lib/context.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import type { Hello } from '../../src/lib/panel-app/protocol/hello.js'
import type { NextAnswer } from '../../src/lib/panel-app/protocol/answer.js'
import { CODE_VERSION } from '../../src/lib/panel-app/package/packages.js'

/*
 * End-to-end choreography: the server conversation answers the real panel
 * app (the built app.ts on the simulated panel of panel-page.ts), and the
 * five alarm-scheduling hardenings are walked as one loop each:
 *
 *   (a) a sleep plan arms the panel's alarms before the draw, and a panel
 *       drop in that window (the app dies, the panel keeps its alarms) leaves
 *       them set;
 *   (b) an old-plan alarm due within 15 min makes the server answer stay with
 *       park_ms = now + 12 h, the app stays up through the minute, the panel's
 *       own refresh is parked, and nothing redraws while it holds;
 *   (c) a planned alarm within a minute of Samsung's refresh minute is snapped
 *       onto it: one alarm, no stay, no second draw;
 *   (d) one alarm per change: the sleep arms the wake alone, and when the
 *       panel loses that alarm nothing is left to bring the frame back (no
 *       spare); the supervisor's startAfterAlarmMs / missedAfterMs decide the
 *       recovery (lifecycle/supervisor.test.ts, lifecycle/facts.test.ts), and
 *       the panel coming back arms the live plan's one alarm, not a spare;
 *   (e) the sleep answer writes the current set_ms/refresh_ms in the one
 *       transaction and does not clobber them with an older copy.
 *
 * The app's clock and the server's are one FakeClock's: nothing runs unless
 * the test moves it, and the questions and answers happen on its time.
 */

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

let ctx: Context
let panel: Panel
let clock: FakeClock
let page: PanelPage
let cleanup: () => void = () => {}
const answers: NextAnswer[] = []

/** The app's questions go to the real conversation; every answer is logged. */
function wire(hello: Hello): NextAnswer {
  const answer = ctx.conversation.answer(panel, hello, clock.now())
  answers.push(answer)
  return answer
}

/** The page on the panel, asking the real conversation (a fresh start). */
function startApp(options: { device?: PanelPage['device']; storage?: Map<string, string> } = {}): PanelPage {
  page = new PanelPage({ clock, wire, pageCode: CODE_VERSION, device: options.device, storage: options.storage })
  return page
}

/** Lets the answer to the last question arrive and be handled (the draw is still under way). */
async function answerArrives(): Promise<void> {
  await page.clock.advance(110)
}

/** The last answer of this kind since the answers were last cleared. */
function last(action: NextAnswer['action']): NextAnswer | undefined {
  for (let i = answers.length - 1; i >= 0; i--) if (answers[i]!.action === action) return answers[i]
  return undefined
}

/** The alarms the app has recorded in its own storage (panel/alarms.ts). */
function recorded(): { ms: number; set_ms: number | null; id: number | null; again: boolean }[] {
  return JSON.parse(page.storage.get('frame.alarms') ?? 'null') ?? []
}

function scheduler(entries: ReturnType<typeof imageEntry>[], pictures: { data: Buffer; title: string }[] = [TEST_PICTURE], standby: 'wifi' | 'deep' = 'wifi') {
  ctx.schedulers.replace(panel.id, { standby, entries }, pictures)
}

/** The pictures the app downloaded so far. */
const downloads = (): string[] => page.events.filter((e) => e.startsWith('download '))

beforeEach(() => {
  clock = new FakeClock(0)
  const env: AppTest = setup({ download: () => Promise.resolve(PNG), clock })
  ctx = env.ctx
  panel = env.panel
  cleanup = env.cleanup
})

afterEach(() => {
  cleanup()
  answers.length = 0
})

describe('alarm-scheduling choreography, server and app together', () => {
  it('(a) arms a sleep plan before the draw, and a panel drop in that window leaves the alarms set', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])

    startApp()
    await answerArrives()
    const wake = now + 3 * HOUR

    // The wake alone was set before the picture was drawn (45ddec): the panel
    // has it before the draw. One alarm per change (Frame 9356c43), no spare
    // for the change after the next.
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(wake)
    expect(page.device.alarms).toEqual([wake])
    expect(page.events).toEqual(['ask start', expect.stringMatching(/^download /)])  // no draw yet
    const firstSet = recorded().find((a) => a.ms === wake)!
    expect(firstSet.set_ms).toBe(wake)
    expect(firstSet.id).toBe(1)
    expect(firstSet.again).toBe(false)

    // The panel drops (the app dies) in the window before the sleep: the app's
    // storage goes, the panel's hardware does not. The alarms it was given are
    // still on the panel, so the drop cannot lose them.
    const originalWakeId = firstSet.id!
    page.close()
    const restarted = startApp({ device: page.device, storage: new Map() })
    await restarted.clock.advance(110)
    expect(page.device.alarmById.get(originalWakeId)).toBe(wake)  // still set after the app died
    expect(recorded().some((a) => a.ms === wake)).toBe(true)  // and it re-armed/recorded them
  })

  it('(b) holds up past an old-plan alarm inside 15 min, parks the refresh 12 h out, and the server sleeps on the new plan after it', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    // The old plan wakes at 20:10; the app has it set.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('10 20 * * *')])
    startApp()
    await answerArrives()
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(now + 10 * MIN)
    await page.clock.advance(100 * 1000)  // the first picture drawn and its refresh over, the sleep not yet settled for

    // A plan change while the app is still up: the new wake is 23:00, but the
    // panel still carries the old 20:10.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])
    page.ask('poll')
    const askedAt = clock.now()
    await answerArrives()
    const hold = last('stay')!
    expect(hold.action).toBe('stay')
    expect(hold.wake_ms).toBe(now + 3 * HOUR)
    expect(hold.park_ms).toBe(askedAt + 12 * HOUR)
    expect(hold.refresh_ms).toBe(askedAt + 12 * HOUR)

    // The panel's own refresh is parked out twelve hours with the stay (the
    // app reports it), and the plan's alarms were set, without a spare.
    expect(page.device.screenRefresh).toEqual({
      hour: new Date(hold.park_ms!).getHours(),
      minute: new Date(hold.park_ms!).getMinutes(),
    })
    expect(page.reported('parked').at(-1)).toMatchObject({ until: new Date(hold.park_ms!).toString() })
    expect(page.device.alarms).toContain(now + 3 * HOUR)
    expect(page.reports.some((r) => r.event === 'sleep')).toBe(false)

    // The app stayed up through the minute the old alarm is due (30 s past it
    // is still the hold), and did not redraw the picture while it held.
    clock.set(now + 10 * MIN + 30 * 1000)
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    const stillHolding = last('stay')!
    expect(stillHolding.park_ms).toBe(now + 10 * MIN + 30 * 1000 + 12 * HOUR)
    expect(page.reports.some((r) => r.event === 'sleep')).toBe(false)
    expect(page.device.screenRefresh).not.toEqual({ hour: 20, minute: 10 })  // never the old refresh minute
    const downloadsWhileHolding = downloads().length
    await page.clock.advance(5 * MIN)
    expect(downloads().length).toBe(downloadsWhileHolding)  // nothing redrew

    // Past the one-minute-past window the server sleeps on the new plan; the
    // app has stayed up through the minute and only then is told to sleep.
    clock.set(now + 12 * MIN)
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    expect(last('sleep')!.wake_ms).toBe(now + 3 * HOUR)
  })

  it('(c) snaps a planned alarm within a minute of the refresh minute onto it, with no stay and one draw', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    // A first sleep to put the panel's refresh in the state (as the last deep
    // sleep left it: a panel-clock alarm can carry seconds).
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 21 * * *')])
    startApp()
    await answerArrives()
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
    page.ask('poll')
    await answerArrives()
    const answer = answers[0]!
    expect(answer.action).toBe('sleep')  // no stay
    expect(answer.wake_ms).toBe(snapped)  // snapped onto the refresh minute
    expect(answer.refresh_ms).toBe(snapped)
    expect(answer.park_ms).toBeNull()
    // One alarm, at the refresh: not the plan's 12:01:00 as well.
    expect(page.device.alarms).toContain(snapped)
    expect(page.device.alarms).not.toContain(plan.getTime())
    expect(page.events).not.toContain('goToSleep')  // no hold put it to sleep
  })

  it('(d) one alarm per change: the sleep arms the wake alone, a lost wake leaves the frame down, and a boot re-arms the live plan', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    // One nightly picture: the app sleeps at 23:00 on the alarm, and the
    // change after the next is the same time a day later. Frame 9356c43
    // removed the next-day spare: one change, one alarm.
    const night = await picture(4, 4, '#00f')
    scheduler([fresh('0 23 * * *', 0)], [{ data: night, title: 'night' }])
    startApp()
    await answerArrives()
    const wake = now + 3 * HOUR
    expect(answers[0]!.wake_ms).toBe(wake)
    // The wake alone is on the panel: no next-day spare beside it.
    expect(page.device.alarms).toEqual([wake])
    expect(recorded()).toEqual([{ ms: wake, set_ms: wake, id: 1, again: false }])

    // The panel was supposed to ring at 23:00 but lost that alarm. The
    // next-day spare is gone (Frame 9356c43): one change, one alarm, so
    // nothing is left on the panel to ring beside the change, and the frame
    // stays down until it comes back.
    const wakeId = recorded()[0]!.id!
    page.device.alarmById.delete(wakeId)
    page.device.alarms = page.device.alarms.filter((ms) => ms !== wake)
    expect(page.device.alarmById.has(wakeId)).toBe(false)
    expect(page.device.alarms).not.toContain(wake)

    // The supervisor's recovery for a lost wake — startAfterAlarmMs (1 min)
    // after an alarm it did not ask for, and missedAfterMs (15 min) to mark
    // it missed — is what would bring the frame back, and those rules are
    // covered by lifecycle/supervisor.test.ts ("starts an app that did not
    // ask KICK_AFTER after it") and lifecycle/facts.test.ts ("an alarm the
    // app did not ask at is rung, then missed, noted once"). This page is not
    // started by the supervisor (its MDC is not wired to the simulated page),
    // so the assertions here are the app side: at both timings nothing woke
    // it, the panel carries no spare beside the lost alarm, and the frame is
    // still down. The timings, not a spare, decide the recovery.
    clock.set(wake + TIMINGS.supervisor.startAfterAlarmMs)
    expect(answers).toHaveLength(1)  // no question since the first plan: nothing woke it
    expect(page.device.alarms).toEqual([])  // the lost alarm is gone, no spare beside it
    clock.set(wake + TIMINGS.supervisor.missedAfterMs)
    expect(answers).toHaveLength(1)  // still no question
    expect(downloads()).toHaveLength(1)
    expect(page.device.alarms).toEqual([])

    // The panel comes back — a manual boot here; the supervisor's own recovery
    // is the lifecycle test — and asks: the server answers the live plan, and
    // the app arms its one alarm, the next night, with no spare beside it.
    await page.boot('button')
    await answerArrives()
    const answer = answers[answers.length - 1]!
    expect(answer.action).toBe('sleep')
    expect(answer.wake_ms).toBe(wake + DAY)  // the next night, live again
    expect(page.device.alarms).toEqual([wake + DAY])  // one alarm, no spare
    expect(page.device.alarms).not.toContain(wake + 2 * DAY)
  })

  it('(e) the sleep answer does not clobber panel state: set_ms/refresh_ms survive the one commit', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 21 * * *')])
    startApp()
    await answerArrives()
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(now + HOUR)

    // An older plan's alarms (and its refresh) are in the committed state: one
    // still to ring from that plan, one past it, and its refresh past.
    ctx.db.update(panelState).set({ setMs: [now + 2 * HOUR, now - 2 * HOUR], refreshMs: now - 2 * HOUR }).run()

    // A new plan: the answer keeps the older alarm still to ring and adds the
    // current plan's wake, in one commit, not with the older copy alone.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])
    const save = vi.spyOn(ctx.states, 'save')
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    expect(save).toHaveBeenCalledTimes(1)  // the single transaction
    const answer = answers[0]!
    expect(answer.action).toBe('sleep')
    expect(answer.wake_ms).toBe(now + 3 * HOUR)
    const saved = ctx.db.select().from(panelState).where(eq(panelState.panelId, panel.id)).get()!
    expect(saved.setMs).toEqual([now + 2 * HOUR, now + 3 * HOUR])  // the union, not the old copy alone
    expect(saved.refreshMs).toBe(now + 3 * HOUR)  // the refresh rode on the alarm, not the old one
    // The app's own read-back records (set_ms/id per alarm) are untouched by
    // the server's answer: it never writes the app's storage.
    expect(recorded().some((a) => a.ms === now + HOUR && a.set_ms === now + HOUR && a.id)).toBe(true)
    expect(recorded().some((a) => a.ms === now + 3 * HOUR && a.set_ms === now + 3 * HOUR && a.id)).toBe(true)
    save.mockRestore()
  })

  it('(f) a park cancels the Tizen launch alarm from a Wi-Fi-off sleep and parks the refresh 12 h out (Frame c9d6101)', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('10 20 * * *')])
    startApp()
    await answerArrives()
    expect(answers[0]!.action).toBe('sleep')

    // The panel still carries a Tizen launch alarm for the old 20:10, from an
    // earlier Wi-Fi-off sleep (launchAlarm adds one). A park must clear it, or
    // it would wake the panel again while the app holds.
    page.device.launchAlarms.push(now + 10 * MIN)
    expect(page.device.launchAlarms).toContain(now + 10 * MIN)

    // A plan change while the app is up: the new wake is 23:00, the old 20:10
    // is still due, so the server holds and parks.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 23 * * *')])
    page.ask('poll')
    await answerArrives()
    const hold = last('stay')!
    expect(hold.action).toBe('stay')
    expect(hold.park_ms).toBeDefined()
    expect(hold.refresh_ms).toBe(hold.park_ms)

    // The park cancelled Tizen's alarms (launchAlarms([])) and parked the
    // refresh out twelve hours, reporting both.
    expect(page.device.launchAlarms).toEqual([])
    expect(page.reported('parked').at(-1)).toMatchObject({
      tizen: { ok: true },
      until: new Date(hold.park_ms!).toString(),
    })
  })
})
