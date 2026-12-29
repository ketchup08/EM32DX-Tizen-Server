import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  setup,
  PNG,
  TEST_PICTURE,
  image as imageEntry,
  wake as wakeEntry,
  type AppTest,
} from '../helpers/panel-app.js'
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
import type { AppState } from '../../src/lib/api-schemas.js'
import { decideNext, withDecision, type Facts } from '../../src/lib/panel-app/conversation/decide.js'
import type { Scheduler } from '../../src/lib/panel-app/scheduler/model.js'

/*
 * Frame-equivalence tests for 1.145.652 / commit 9356c43 ("Samsung: one alarm
 * for a change again, the ones beside it waited out"), run end to end: the
 * server's conversation answers the real panel app on the simulated panel, and
 * each case walks one of Frame's behaviors from docs/WAKE.md ("Stare budziki
 * ... 27.12"), docs/PLAN.md 3.3zzz842 and ha-addon/CHANGELOG.md 1.145.652:
 *
 *   (g) one change, several alarms standing: only the rung wake acts, the rest
 *       are waited out (held past them, inside the 15 min window), and no
 *       second alarm and no second draw is made at the change;
 *   (h) the standing moment wins: a plan re-read a few seconds off the alarm
 *       already on the panel is snapped onto it, so one alarm is armed;
 *   (i) the wait-out is durable: the extras a sleep keeps in set_ms are held
 *       past by the next answer instead of being slept through;
 *   (j) the spare is gone: no next-day backup rings beside the following
 *       change, and a lost wake leaves nothing to ring beside it (the
 *       supervisor's startAfterAlarmMs / missedAfterMs recover it, not a spare);
 *   (k) regression: forgetRung drops only the rung that rang and what is past
 *       a minute, and snapToRefresh / parkMs behave as before.
 *
 * The app's clock and the server's are one FakeClock's: nothing runs unless the
 * test moves it, and the questions and answers happen on its time.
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

/** The pictures the app downloaded so far. */
const downloads = (): string[] => page.events.filter((e) => e.startsWith('download '))

function scheduler(entries: ReturnType<typeof imageEntry>[], pictures: { data: Buffer; title: string }[] = [TEST_PICTURE], standby: 'wifi' | 'deep' = 'wifi') {
  ctx.schedulers.replace(panel.id, { standby, entries }, pictures)
}

/** The panel's alarms as the app recorded them and the server holds them (set_ms). */
function serverSetMs(): number[] {
  return ctx.db.select().from(panelState).where(eq(panelState.panelId, panel.id)).get()!.setMs
}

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

describe('Frame 1.145.652 (9356c43) equivalence, server and app together', () => {
  it('(g) one change, several alarms standing: only the rung wake acts, the rest are waited out, and no second alarm or draw is made', async () => {
    const now = at('2026-12-21T19:40')
    clock.set(now)
    // The change and its wake are the same moment: one nightly picture.
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 20 * * *')])
    startApp()
    await answerArrives()
    const change = now + 20 * MIN
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(change)
    expect(page.device.alarms).toEqual([change])

    // Several alarms stand for that one change: the wake itself, plus ones
    // from an older plan four and nine minutes off — beyond the wake's early
    // window, inside the hold window. Frame 9356c43 waits the ones beside it
    // out instead of arming a second alarm for the change.
    const beside = [change + 4 * MIN, change + 9 * MIN]
    ctx.db.update(panelState).set({ setMs: [change, ...beside] }).run()
    // The harness drops every alarm when the panel wakes; put the ones that
    // were still to ring back, as the panel keeps them.
    page.device.alarms = [change, ...beside]

    await page.clock.advance(change - clock.now())
    await page.wake('alarm') // the rung at the change acts; the panel wakes for it
    // The harness' wake clears the panel's alarms: put the two that were still
    // to ring back, and let the app's question be answered with them standing.
    page.device.alarms = [...beside]
    const wokeAt = clock.now()
    await answerArrives()

    // The answer is a hold, not a sleep: the panel stays up past the last of
    // the ones beside the change (its 90 s tail), well inside the 15 min window.
    const held = last('stay')!
    expect(held.action).toBe('stay')
    expect(held.park_ms).toBe(wokeAt + TIMINGS.hold.parkMs)
    // It carries the following change's alarm and none of the ones beside the
    // change: no second alarm is armed for it.
    expect(held.wake_ms).toBe(change + DAY)
    expect(held.wakes_ms).toEqual([])
    // The app armed nothing beside the change: its memory holds only the
    // following change, not a recomputation of it.
    expect(recorded().map((a) => a.ms)).toEqual([change + DAY])

    // Nothing is drawn again while the ones beside the change are waited out:
    // the picture was drawn once, at the wake, and no download follows.
    const drawsAtWake = downloads().length
    await page.clock.advance(2 * MIN)
    expect(downloads()).toHaveLength(drawsAtWake)

    // The hold runs to the last of them + 90 s and no further: one second
    // before the tail it still holds, two seconds after it sleeps on the
    // following change, and the extras are dropped as past — one alarm again.
    clock.set(change + 9 * MIN + 89 * 1000)
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    expect(last('stay')).toBeDefined()
    clock.set(change + 9 * MIN + 91 * 1000)
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    expect(last('sleep')!.wake_ms).toBe(change + DAY)
    expect(serverSetMs()).toEqual([change + DAY])
    expect(recorded().map((a) => a.ms)).toEqual([change + DAY])
  })

  it('(h) the standing moment wins: a plan re-read five seconds off the alarm already standing is snapped onto it, and one alarm is armed', async () => {
    const now = at('2026-12-21T19:50')
    clock.set(now)
    scheduler([imageEntry('0 20 * * *'), wakeEntry('0 20 * * *')])
    const standing = at('2026-12-21T20:00:05') // the alarm already standing (an earlier reckoning)
    const computed = at('2026-12-21T20:00:00') // the plan re-read: five seconds off
    expect(computed).not.toBe(standing)

    // The server's set_ms holds the standing moment (what the panel has set);
    // the plan this question reckons says 20:00:00. The answer must be the
    // standing one, so the app arms one alarm and not a second for the change.
    ctx.db.update(panelState).set({ setMs: [standing] }).run()
    startApp()
    await answerArrives()

    // The server passes the standing 20:00:05, not the recomputed 20:00:00.
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(standing)
    expect(answers[0]!.refresh_ms).toBe(standing)
    // One alarm: the panel carries the standing one and not the recomputed one,
    // and the app recorded exactly that one.
    expect(page.device.alarms).toEqual([standing])
    expect(recorded().map((a) => a.ms)).toEqual([standing])
    expect(page.device.alarms).not.toContain(computed)
  })

  it('(i) the wait-out is durable: the extras a sleep keeps in set_ms are held past by the next answer, not slept through', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    // The wake is 21:00; 21:10 is an older plan's alarm still standing on the
    // panel and in set_ms, past the minute but inside the hold window at the
    // wake. Frame sleeps with the extras (union) and waits them out next time.
    const wake = now + 60 * MIN
    const extra = wake + 10 * MIN
    scheduler([imageEntry('0 21 * * *'), wakeEntry('0 21 * * *')])
    ctx.db.update(panelState).set({ setMs: [extra] }).run()
    startApp()
    page.device.alarms = [extra] // the older plan's alarm is still on the panel
    await answerArrives()

    // The sleep to 21:00 kept the extra (the union, not a replacement), and
    // the panel carries both.
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(wake)
    expect(serverSetMs()).toEqual([wake, extra])
    expect(page.device.alarms).toEqual(expect.arrayContaining([wake, extra]))

    // The wake at 21:00: the extra is 10 min ahead, inside the 15 min window,
    // so the next answer holds past it instead of sleeping through it.
    await page.clock.advance(wake - clock.now() + 30 * 1000) // the panel rings at 21:00; the app is up a moment later
    await page.wake('alarm') // the rung at 21:00
    page.device.alarms = [extra] // the harness clears all on wake; the extra was still to ring
    const wokeAt = clock.now()
    await answerArrives()

    const held = last('stay')!
    expect(held.action).toBe('stay')
    expect(held.wake_ms).toBe(wake + DAY) // the following night, not the extra
    expect(held.wakes_ms).toEqual([])
    expect(held.park_ms).toBe(wokeAt + TIMINGS.hold.parkMs)
    // The app armed no alarm for the extra; only the following night.
    expect(recorded().map((a) => a.ms)).toEqual([wake + DAY])

    // Past the extra + 90 s the hold is over: the app sleeps on the following
    // night and the extra is dropped as past — one alarm again.
    clock.set(extra + 91 * 1000)
    answers.length = 0
    page.ask('poll')
    await answerArrives()
    expect(last('sleep')!.wake_ms).toBe(wake + DAY)
    expect(serverSetMs()).toEqual([wake + DAY])
    expect(recorded().map((a) => a.ms)).toEqual([wake + DAY])
  })

  it('(j) the spare is gone: no next-day backup rings beside the following change, and a lost wake leaves nothing to ring beside it', async () => {
    const now = at('2026-12-21T20:00')
    clock.set(now)
    scheduler([imageEntry('0 23 * * *'), wakeEntry('0 23 * * *')])
    startApp()
    await answerArrives()
    const tonight = now + 3 * HOUR
    // One alarm per change (Frame 9356c43): the sleep armed tonight's wake
    // alone, with no next-day backup beside it (the old spare is gone).
    expect(answers[0]!.action).toBe('sleep')
    expect(answers[0]!.wake_ms).toBe(tonight)
    expect(page.device.alarms).toEqual([tonight])
    expect(recorded().map((a) => a.ms)).toEqual([tonight])

    // The following change: the app wakes at tonight 23:00 and sleeps on
    // tomorrow 23:00, arming that one alarm and no second one beside it.
    await page.clock.advance(tonight - clock.now())
    await page.wake('alarm')
    await answerArrives()
    const tomorrow = tonight + DAY
    expect(last('sleep')!.wake_ms).toBe(tomorrow)
    expect(page.device.alarms).toEqual([tomorrow])  // one alarm, not the wake plus a next-day spare stacked on it
    expect(recorded().map((a) => a.ms)).toEqual([tomorrow])
    expect(page.device.alarms).not.toContain(tomorrow + DAY)

    // The lost wake: the panel lost tomorrow's alarm. Nothing is left to ring
    // beside it, and the app gets no question at the supervisor's timings —
    // the recovery is the supervisor's startAfterAlarmMs / missedAfterMs
    // (lifecycle/supervisor.test.ts, lifecycle/facts.test.ts), not a spare.
    const id = recorded()[0]!.id!
    page.device.alarmById.delete(id)
    page.device.alarms = page.device.alarms.filter((ms) => ms !== tomorrow)
    const before = answers.length
    clock.set(tomorrow + TIMINGS.supervisor.startAfterAlarmMs)
    expect(answers).toHaveLength(before)  // no question: nothing woke the app
    expect(page.device.alarms).toEqual([])  // no spare beside the lost alarm
    clock.set(tomorrow + TIMINGS.supervisor.missedAfterMs)
    expect(answers).toHaveLength(before)
    expect(page.device.alarms).toEqual([])

    // The panel comes back (a manual boot here; the supervisor's own recovery
    // is the lifecycle test) and arms the live plan's one alarm — the
    // following night — with no spare beside it.
    await page.boot('button')
    await answerArrives()
    const answer = answers.at(-1)!
    expect(answer.action).toBe('sleep')
    expect(answer.wake_ms).toBe(tomorrow + DAY)
    expect(page.device.alarms).toEqual([tomorrow + DAY])
    expect(page.device.alarms).not.toContain(tomorrow + 2 * DAY)
    expect(recorded().map((a) => a.ms)).toEqual([tomorrow + DAY])
  })

  it('(k) regression: the sleep union drops only the rung that rang and what is past a minute; the refresh snap and the 12 h park are unchanged', () => {
    const NOW = at('2026-12-21T20:00')
    const SEC = 1000
    const MIN = 60 * SEC
    const HOUR = 60 * MIN
    const base = { asleep: false, wakeAt: null, wakes: [], standby: true, sleptAt: null, shown: 'abc', rebootFor: null, rebootTries: 0, rebootAt: null, setMs: [], refreshMs: null } as unknown as AppState

    // The deep-sleep alarm the panel just woke for: its value is 2 min ahead
    // of the wake it rang for (the clock's gain), so it is in set_ms ahead of
    // now but is the rung and goes. An alarm 30 s past (inside the minute:
    // holding), one 90 s past (past the minute: gone), and one still ahead:
    // only the rung and the 90 s-past drop; the wake is added.
    const rung = NOW - 10 * MIN
    const rungAlarm = NOW - 8 * MIN
    const slept = withDecision(
      { ...base, setMs: [rungAlarm, NOW - 30 * SEC, NOW - 90 * SEC, NOW + 2 * HOUR] },
      { action: 'sleep', wakeAt: NOW + 3 * HOUR, alarm: NOW + 3 * HOUR, standby: true },
      NOW,
      TIMINGS,
      rung,
      true,
    )
    expect(slept.setMs).toEqual([NOW - 30 * SEC, NOW + 2 * HOUR, NOW + 3 * HOUR])

    // A hold still keeps the old alarm it waits past, parks the refresh 12 h
    // out, and leaves the plan's refresh alone (Frame 434062 / 98e80a).
    const hold = withDecision(
      { ...base, setMs: [NOW + 5 * MIN], refreshMs: NOW + 3 * HOUR },
      { action: 'stay', alarms: [NOW + 7 * HOUR], parkMs: NOW + 12 * HOUR },
      NOW,
      TIMINGS,
    )
    expect(hold.setMs).toEqual([NOW + 5 * MIN, NOW + 7 * HOUR])
    expect(hold.refreshMs).toBe(NOW + 3 * HOUR)

    // snapToRefresh (Frame 98e80a): a wake within a minute of the refresh
    // minute rides it, with no park; a hold still parks 12 h out.
    const facts = (f: Partial<Facts> & { nextWakeIn: number }): Facts => ({
      now: NOW,
      build: '1',
      offered: '1',
      charging: false,
      scheduler: { standby: 'wifi', entries: [] } as Scheduler,
      timeline: { current: { from: 'default' }, earlyMs: 3 * MIN, nowExpired: false, nextWake: NOW + f.nextWakeIn, nextPictureAt: null },
      downloading: false,
      reboot: { for: null, tries: 0, at: null },
      clock: { gain: null, setAt: null },
      setMs: [],
      refreshMs: null,
      lastWakeAt: null,
      woken: false,
      ...f,
    })
    expect(decideNext(facts({ nextWakeIn: 20 * MIN + 30 * SEC, refreshMs: at('2026-12-21T20:20') }), TIMINGS)).toMatchObject({
      action: 'sleep',
      wakeAt: at('2026-12-21T20:20'),
    })
    expect(decideNext(facts({ setMs: [NOW + 5 * MIN], nextWakeIn: 7 * HOUR }), TIMINGS)).toMatchObject({
      action: 'stay',
      parkMs: NOW + 12 * HOUR,
    })
  })
})
