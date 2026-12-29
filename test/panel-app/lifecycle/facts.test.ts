import { describe, expect, it } from 'vitest'
import type { AppState } from '../../../src/lib/api-schemas.js'
import { newRuntime, type AppRuntime } from '../../../src/lib/panel-app/lifecycle/state-store.js'
import { observe } from '../../../src/lib/panel-app/lifecycle/facts.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'
import { toIso } from '../../../src/lib/time.js'
import { at } from '../../helpers/time.js'

const MIN = 60_000
const T = TIMINGS.supervisor
const iso = (local: string) => toIso(at(local))

/** A panel whose app runs and last asked at 11:59, installed a day ago, awake. */
function state(change: Partial<AppState> = {}): AppState {
  return {
    active: true,
    seenAt: iso('2026-10-28T11:59'),
    build: '2.0.0',
    code: null,
    screen: null,
    battery: 80,
    charging: false,
    shown: null,
    asleep: false,
    wakeAt: null,
    sleptAt: null,
    rebootFor: null,
    rebootAt: null,
    rebootTries: 0,
    installedAt: iso('2026-10-27T12:00'),
    standby: true,
    wakes: [],
    setMs: [],
    refreshMs: null,
    scheduler: null,
    clockGain: null,
    clockSetAt: null,
    ...change,
  }
}

/** Asleep since 22:00 the day before, its alarm at 07:00. */
const asleep = (change: Partial<AppState> = {}) =>
  state({ asleep: true, standby: false, sleptAt: iso('2026-10-27T22:00'), wakes: [iso('2026-10-28T07:00')], wakeAt: iso('2026-10-28T07:00'), seenAt: iso('2026-10-27T22:00'), ...change })

function facts(s: AppState, local: string, { runtime = {}, schedulerPending = false, msUntilSurelyDown = 0 }: { runtime?: Partial<AppRuntime>; schedulerPending?: boolean; msUntilSurelyDown?: number } = {}) {
  return observe({ state: s, runtime: { ...newRuntime(), ...runtime }, schedulerPending, msUntilSurelyDown, startedAt: at('2026-10-28T00:00'), clockGain: TIMINGS.clock.gain, now: at(local) }, T)
}

describe('what the supervisor sees', () => {
  it('an awake app is silent once not heard from for three minutes', () => {
    expect(facts(state(), '2026-10-28T12:01')).toMatchObject({ silent: false, lost: false })
    expect(facts(state(), '2026-10-28T12:02')).toMatchObject({ silent: true, lost: false, silentStartsLeft: true })
    // Silent after its starts: lost.
    expect(facts(state(), '2026-10-28T12:10', { runtime: { silentStarts: T.silentStarts } })).toMatchObject({ silent: true, silentStartsLeft: false, lost: true })
    // Never ran: lost.
    expect(facts(state({ active: false }), '2026-10-28T12:00').lost).toBe(true)
  })

  it('an alarm the app did not ask at is rung, then missed, noted once', () => {
    expect(facts(asleep(), '2026-10-28T06:59')).toMatchObject({ rungAlarm: null, alarmStartDue: false })
    expect(facts(asleep(), '2026-10-28T07:00')).toMatchObject({ rungAlarm: at('2026-10-28T07:00'), alarmStartDue: false, missed: false })
    expect(facts(asleep(), '2026-10-28T07:01')).toMatchObject({ alarmStartDue: true, missed: false })
    expect(facts(asleep(), '2026-10-28T07:15')).toMatchObject({ missed: true, newlyMissed: true, lost: true })
    expect(facts(asleep(), '2026-10-28T07:15', { runtime: { missedWake: iso('2026-10-28T07:00') } })).toMatchObject({ missed: true, newlyMissed: false })
    // Heard from after it went down (just before the alarm, as it rings early): it runs.
    expect(facts(asleep(), '2026-10-28T07:15', { runtime: { heardAt: at('2026-10-28T06:59') } })).toMatchObject({ rungAlarm: null, missed: false })
    // Heard from before it went down: that is of the evening before.
    expect(facts(asleep(), '2026-10-28T07:15', { runtime: { heardAt: at('2026-10-27T21:59'), wentDownAt: at('2026-10-27T22:00') } }).missed).toBe(true)
  })

  it('woken over the network once per alarm, only asleep in the network', () => {
    const wifi = asleep({ standby: true })
    expect(facts(wifi, '2026-10-28T07:02').wakeOnLanForAlarm).toBe(true)
    expect(facts(wifi, '2026-10-28T07:02', { runtime: { wokenFor: iso('2026-10-28T07:00') } }).wakeOnLanForAlarm).toBe(false)
    expect(facts(asleep(), '2026-10-28T07:02').wakeOnLanForAlarm).toBe(false)
  })

  it('a reinstall still silent after ten minutes is stale', () => {
    const runtime = { reinstallPending: true, reinstalledAt: at('2026-10-28T12:00') }
    expect(facts(state(), '2026-10-28T12:09', { runtime }).reinstallStale).toBe(false)
    expect(facts(state(), '2026-10-28T12:10', { runtime }).reinstallStale).toBe(true)
  })

  it('on battery, starts without an answer space out, doubling', () => {
    const runtime = { unanswered: T.frozenStarts + 2, startTriedAt: at('2026-10-28T12:00') } // the second extra one: 10 minutes
    expect(facts(state(), '2026-10-28T12:09', { runtime }).backingOff).toBe(true)
    expect(facts(state(), '2026-10-28T12:10', { runtime }).backingOff).toBe(false)
    expect(facts(state({ charging: true }), '2026-10-28T12:01', { runtime }).backingOff).toBe(false)
    expect(facts(state(), '2026-10-28T12:01', { runtime: { ...runtime, unanswered: T.frozenStarts } }).backingOff).toBe(false)
  })

  it('a panel up between its alarms woke by the button, unless it is settling, near an alarm, or in the network with nothing waiting', () => {
    expect(facts(asleep(), '2026-10-28T03:00')).toMatchObject({ buttonWake: true, settling: false, nearAlarm: false })
    expect(facts(asleep({ sleptAt: iso('2026-10-28T02:57') }), '2026-10-28T03:00')).toMatchObject({ buttonWake: false, settling: true })
    expect(facts(asleep(), '2026-10-28T06:58')).toMatchObject({ buttonWake: false, nearAlarm: true })
    expect(facts(asleep(), '2026-10-28T07:12')).toMatchObject({ buttonWake: false, nearAlarm: true })
    expect(facts(asleep({ standby: true }), '2026-10-28T03:00').buttonWake).toBe(false)
    expect(facts(asleep({ standby: true }), '2026-10-28T03:00', { schedulerPending: true }).buttonWake).toBe(true)
    expect(facts(state(), '2026-10-28T12:00').buttonWake).toBe(false) // awake
  })

  it('Samsung’s screen refresh comes about a panel’s day before the alarm it rides on', () => {
    // Asleep since 22:00 two days before, the refresh set for 03:00 the day after; the clock gains, so the
    // panel's day is a little shorter, and the refresh a day earlier comes just before 03:00.
    const s = asleep({ sleptAt: iso('2026-10-26T22:00') })
    const runtime = { refreshFor: at('2026-10-29T03:00') }
    const day = 86_400_000 / (1 + TIMINGS.clock.gain)
    const moment = at('2026-10-29T03:00') - day
    const near = observeAt(s, runtime, moment)
    expect(near.refreshWake).toBe(true)
    expect(near.buttonWake).toBe(false)
    expect(observeAt(s, runtime, moment + 10 * MIN).refreshWake).toBe(false)
    expect(observeAt(asleep({ standby: true, sleptAt: iso('2026-10-26T22:00') }), runtime, moment).refreshWake).toBe(false) // in the network: no refresh
  })

  it('a wake that is no plan check is unplanned: a refresh, an old alarm, or the panel up without its app — not a plan check, the button, or going down', () => {
    // Samsung's refresh, asleep in the deep sleep the clock gains through.
    const refresh = asleep({ sleptAt: iso('2026-10-26T22:00') })
    const refreshRuntime = { refreshFor: at('2026-10-29T03:00') }
    const day = 86_400_000 / (1 + TIMINGS.clock.gain)
    const moment = at('2026-10-29T03:00') - day
    expect(observeAt(refresh, refreshRuntime, moment).unplannedWake).toBe(true)
    // An alarm of an older plan, ringing or due: not the current sleep's.
    const old = asleep({ wakes: [iso('2026-10-28T07:00')], setMs: [at('2026-10-28T03:00')] })
    expect(observeAt(old, {}, at('2026-10-28T03:01')).unplannedWake).toBe(true)
    // The panel is up without its app heard from: unplanned (the rules keep it from starting a healthy one).
    expect(observeAt(state(), {}, at('2026-10-28T12:00')).unplannedWake).toBe(true)
    // A plan check (an alarm of the current sleep near), the button, or going down: not.
    expect(observeAt(asleep(), {}, at('2026-10-28T06:58')).unplannedWake).toBe(false)  // near the 07:00 alarm (a plan check)
    expect(observeAt(asleep(), {}, at('2026-10-28T03:00')).unplannedWake).toBe(false)  // asleep, no non-plan wake due (the button's own rule)
    expect(observeAt(asleep(), {}, at('2026-10-28T03:00'), 1000).unplannedWake).toBe(false)  // going down
  })

  it('the sleep-time re-check is due once its time comes', () => {
    const runtime = { lookAgainAt: at('2026-10-28T03:00:01') }
    expect(observeAt(asleep(), runtime, at('2026-10-28T03:00')).lookAgainDue).toBe(false)
    expect(observeAt(asleep(), runtime, at('2026-10-28T03:00:02')).lookAgainDue).toBe(true)
  })

  it('the launcher asks for an alarm rung or about to ring; Tizen’s own alarm starts the app after the last one', () => {
    expect(facts(asleep(), '2026-10-28T06:58')).toMatchObject({ launcherAlarm: at('2026-10-28T07:00'), selfStartCovers: false })
    expect(facts(asleep(), '2026-10-28T06:57').launcherAlarm).toBeNull()
    expect(facts(asleep(), '2026-10-28T06:58', { runtime: { selfStart: true } }).selfStartCovers).toBe(true)
    const two = asleep({ wakes: [iso('2026-10-28T07:00'), iso('2026-10-28T07:30')] })
    expect(facts(two, '2026-10-28T07:00', { runtime: { selfStart: true } }).selfStartCovers).toBe(false) // not the last alarm
  })

  it('heard from lately, going down, and what is due again', () => {
    expect(facts(state(), '2026-10-28T12:00', { runtime: { heardAt: at('2026-10-28T11:59') } })).toMatchObject({ heardRecently: true, quietSinceStart: false })
    expect(facts(state(), '2026-10-28T12:00')).toMatchObject({ heardRecently: false, quietSinceStart: true }) // nothing heard since the server started at 00:00
    expect(facts(state(), '2026-10-28T12:00', { msUntilSurelyDown: 1000 }).goingDown).toBe(true)
    const runtime = { startTriedAt: at('2026-10-28T11:59'), installTriedAt: at('2026-10-28T11:50'), buttonLookedAt: null, reinstalledAt: at('2026-10-28T11:40') }
    expect(facts(state(), '2026-10-28T12:00', { runtime }).due).toEqual({ start: false, install: true, buttonLook: true, reinstall: false, attend: true })
  })
})

function observeAt(s: AppState, runtime: Partial<AppRuntime>, now: number, msUntilSurelyDown = 0) {
  return observe({ state: s, runtime: { ...newRuntime(), ...runtime }, schedulerPending: false, msUntilSurelyDown, startedAt: 0, clockGain: TIMINGS.clock.gain, now }, T)
}
