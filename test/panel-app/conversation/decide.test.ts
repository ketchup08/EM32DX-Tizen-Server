import { describe, expect, it } from 'vitest'
import type { AppState } from '../../../src/lib/api-schemas.js'
import { asSet, type Decision, decideNext, type Facts, withDecision, withHello } from '../../../src/lib/panel-app/conversation/decide.js'
import type { Scheduler, Standby } from '../../../src/lib/panel-app/scheduler/model.js'
import { TIMINGS } from '../../../src/lib/panel-app/timings.js'
import { toIso } from '../../../src/lib/time.js'
import { toWire } from '../../../src/lib/panel-app/protocol/answer.js'
import { at } from '../../helpers/time.js'

/*
 * The decision for the app's question from plain facts: no database, no
 * packages, no pictures. TIMINGS: never sleep for less than 5 min, ask again
 * after 15 s at least, spare alarms every 30 min with 5 min lead.
 */

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const NOW = at('2026-10-28T12:10')

const scheduler = (standby: Standby): Scheduler => ({
  standby,
  entries: [{ id: 1, type: 'image', cron: '0 19 * * *', image: 'evening', url: null, playlist: null, setAt: null, takenAt: null, options: {} }],
})

/** On battery, nothing going on, the next wake in `nextWakeIn`. */
function facts({ nextWakeIn = 2 * HOUR, standby = 'wifi' as Standby, ...f }: Partial<Facts> & { nextWakeIn?: number; standby?: Standby } = {}): Facts {
  return {
    now: NOW,
    build: '1.0.3',
    offered: '1.0.3',
    charging: false,
    scheduler: scheduler(standby),
    timeline: { current: { from: 'default' }, earlyMs: 3 * MIN, nowExpired: false, nextWake: NOW + nextWakeIn, nextPictureAt: null },
    downloading: false,
    reboot: { for: null, tries: 0, at: null },
    clock: { gain: null, setAt: null },
    setMs: [],
    refreshMs: null,
    lastWakeAt: null,
    woken: false,
    ...f,
  }
}

describe('the decision', () => {
  it.each<[string, Facts, Partial<Decision>]>([
    ['on battery, the next wake in 2 h: sleeps until it, Wi-Fi kept', facts(), { action: 'sleep', wakeAt: NOW + 2 * HOUR, alarm: NOW + 2 * HOUR, standby: true }],
    ['the next wake in 4 min: too close to sleep for, waits for it', facts({ nextWakeIn: 4 * MIN }), { action: 'wait', waitS: 60, why: 'entry-soon' }],
    ['the next wake in 30 s: asks again then', facts({ nextWakeIn: 30 * SEC }), { action: 'wait', waitS: 30, why: 'entry-soon' }],
    ['the next wake in 5 s: asks again after 15 s at least', facts({ nextWakeIn: 5 * SEC }), { action: 'wait', waitS: 15, why: 'entry-soon' }],
    ['a download on its way', facts({ downloading: true }), { action: 'wait', waitS: 15, why: 'download' }],
    ['on the charger: stays', facts({ charging: true }), { action: 'stay' }],
    ['charging never said: as on battery', facts({ charging: null }), { action: 'sleep' }],
    ['a newer package: reboots, the first time', facts({ offered: '1.0.4' }), { action: 'reboot', version: '1.0.4', tries: 1 }],
    ['a newer package, on the charger: reboots all the same', facts({ offered: '1.0.4', charging: true }), { action: 'reboot' }],
    ['the build not said: no reboot', facts({ offered: '1.0.4', build: undefined }), { action: 'sleep' }],
    ['no package yet: no reboot', facts({ offered: null }), { action: 'sleep' }],
    [
      'rebooted for it 10 min ago, still the old build: again',
      facts({ offered: '1.0.4', reboot: { for: '1.0.4', tries: 1, at: NOW - 10 * MIN } }),
      { action: 'reboot', tries: 2 },
    ],
    ['rebooted for it 5 min ago: not yet again', facts({ offered: '1.0.4', reboot: { for: '1.0.4', tries: 1, at: NOW - 5 * MIN } }), { action: 'sleep' }],
    ['rebooted for it 3 times: no more', facts({ offered: '1.0.4', reboot: { for: '1.0.4', tries: 3, at: NOW - HOUR } }), { action: 'sleep' }],
    ['rebooted for an older one: a first reboot for this', facts({ offered: '1.0.5', reboot: { for: '1.0.4', tries: 3, at: NOW - HOUR } }), { action: 'reboot', tries: 1 }],
  ])('%s', (_, f, expected) => expect(decideNext(f, TIMINGS)).toMatchObject(expected))

  describe('a deep sleep: the alarm by the panel clock, which gains', () => {
    const wake = NOW + 10 * HOUR

    it('counts the gain from now, without a known setting of the clock', () => {
      const d = decideNext(facts({ standby: 'deep', nextWakeIn: 10 * HOUR }), TIMINGS)
      expect(d).toEqual({ action: 'sleep', wakeAt: wake, standby: false, alarm: Math.floor(wake - 30 * SEC + 0.0076 * 10 * HOUR) })
    })

    it('counts it from the last setting while the clock is still close to right, with the gain learned', () => {
      const clock = { gain: 0.01, setAt: NOW - HOUR } // 36 s off by now
      expect(decideNext(facts({ standby: 'deep', nextWakeIn: 10 * HOUR, clock }), TIMINGS)).toMatchObject({ alarm: Math.floor(wake - 30 * SEC + 0.01 * 11 * HOUR) })
    })

    it('from now when the clock is too far off by now (the app sets it as it goes to sleep)', () => {
      const clock = { gain: 0.01, setAt: NOW - 5 * HOUR } // 3 min off
      expect(decideNext(facts({ standby: 'deep', nextWakeIn: 10 * HOUR, clock }), TIMINGS)).toMatchObject({ alarm: Math.floor(wake - 30 * SEC + 0.01 * 10 * HOUR) })
    })
  })

  describe('the spare alarms on the charger', () => {
    it('in Wi-Fi sleep: the next wake and the next two half hours at least 5 min ahead', () => {
      expect(decideNext(facts({ charging: true }), TIMINGS)).toEqual({
        action: 'stay',
        alarms: [at('2026-10-28T12:30'), at('2026-10-28T13:00'), at('2026-10-28T19:00')],
      })
    })

    it('in deep sleep: the next wake only', () => {
      expect(decideNext(facts({ charging: true, standby: 'deep' }), TIMINGS)).toEqual({ action: 'stay', alarms: [at('2026-10-28T19:00')] })
    })

    it('skips a wake within the early window for the one after it', () => {
      const soon = facts({ charging: true, now: at('2026-10-28T18:57') })
      expect(decideNext(soon, TIMINGS)).toEqual({ action: 'stay', alarms: [at('2026-10-28T19:30'), at('2026-10-28T20:00'), at('2026-10-29T19:00')] })
    })

    it('leaves out a next wake less than 5 min ahead', () => {
      const s: Scheduler = { ...scheduler('wifi'), entries: [{ ...scheduler('wifi').entries[0]!, cron: '14 12 * * *' }] } // 4 min ahead
      expect(decideNext(facts({ charging: true, scheduler: s }), TIMINGS)).toEqual({ action: 'stay', alarms: [at('2026-10-28T12:30'), at('2026-10-28T13:00')] })
    })
  })
})

describe('the state that goes with it', () => {
  const state = { asleep: false, wakeAt: null, wakes: [], standby: true, sleptAt: null, shown: 'abc', rebootFor: null, rebootTries: 0, rebootAt: null } as unknown as AppState

  it('sleeps: until when, with which standby, since now, and what it set', () => {
    const wakeAt = NOW + 2 * HOUR
    expect(withDecision(state, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW, TIMINGS)).toMatchObject({
      asleep: true,
      wakeAt: toIso(wakeAt),
      wakes: [toIso(wakeAt)],
      standby: false,
      sleptAt: toIso(NOW),
      setMs: [wakeAt],
      refreshMs: wakeAt,
    })
  })

  it('reboots: back in a minute, the screen drawn over', () => {
    expect(withDecision(state, { action: 'reboot', version: '1.0.4', tries: 2 }, NOW, TIMINGS)).toMatchObject({
      rebootFor: '1.0.4',
      rebootTries: 2,
      rebootAt: toIso(NOW),
      asleep: true,
      wakeAt: toIso(NOW),
      wakes: [toIso(NOW)],
      shown: null,
    })
  })

  it('stays with its spare alarms; waits without a change', () => {
    expect(withDecision(state, { action: 'stay', alarms: [NOW + HOUR] }, NOW, TIMINGS)).toEqual({
      ...state,
      wakes: [toIso(NOW + HOUR)],
      setMs: [NOW + HOUR],
      refreshMs: null,
    })
    expect(withDecision(state, { action: 'wait', waitS: 15, why: 'download' }, NOW, TIMINGS)).toBe(state)
  })
})

describe('the state as the app asks', () => {
  const last = { active: false, seenAt: null, asleep: true, build: '1.0.2', code: 'c0de', screen: '2560x1440@1', battery: 70, charging: false, shown: 'abc' } as unknown as AppState

  it('runs and is awake, with what it read of the panel', () => {
    const hello = { reason: 'wake' as const, build: '1.0.3', code: 'd00d', screen: '1440x2560@1', battery: 64, charging: true, shown: 'def' }
    expect(withHello(last, hello, NOW)).toEqual({ ...last, active: true, seenAt: toIso(NOW), asleep: false, build: '1.0.3', code: 'd00d', screen: '1440x2560@1', battery: 64, charging: true, shown: 'def' })
  })

  it('keeps what it did not say as it was last; an empty shown is nothing on the screen', () => {
    expect(withHello(last, { reason: 'poll' }, NOW)).toEqual({ ...last, active: true, seenAt: toIso(NOW), asleep: false })
    expect(withHello(last, { reason: 'poll', build: '', shown: '' }, NOW)).toMatchObject({ build: '1.0.2', shown: null })
  })
})

describe('holding past an older plan (Frame 434062)', () => {
  /** The plan wakes at 19:10; anything the panel has that is not that alarm is from an older plan. */
  const plan = (extra: Partial<Facts> & { nextWakeIn?: number } = {}): Facts => facts({ nextWakeIn: 7 * HOUR, ...extra })

  it('holds up past an old-plan alarm inside the window, with the plan alarms and the refresh parked 12 h out', () => {
    const d = decideNext(plan({ setMs: [NOW + 5 * MIN] }), TIMINGS)
    expect(d).toMatchObject({ action: 'stay', alarms: [NOW + 7 * HOUR], parkMs: NOW + 12 * HOUR })
  })

  it('emits the standing wake within a minute instead of the recomputed one', () => {
    const standing = NOW + 2 * HOUR + 1000
    const d = decideNext(plan({ nextWakeIn: 2 * HOUR + 20 * SEC, setMs: [standing] }), TIMINGS)
    expect(d).toMatchObject({ action: 'sleep', wakeAt: standing })
  })

  it('keeps the computed wake when it is more than a minute from any standing entry', () => {
    const d = decideNext(plan({ nextWakeIn: 2 * HOUR + 61 * SEC, setMs: [NOW + 2 * HOUR] }), TIMINGS)
    expect(d).toMatchObject({ action: 'sleep', wakeAt: NOW + 2 * HOUR + 61 * SEC })
  })

  it('sleeps once the old-plan alarm is further than the window', () => {
    expect(decideNext(plan({ setMs: [NOW + 20 * MIN] }), TIMINGS)).toMatchObject({ action: 'sleep', wakeAt: NOW + 7 * HOUR })
  })

  it('holds while an old-plan alarm is ringing (inside the minute it is past)', () => {
    expect(decideNext(plan({ setMs: [NOW - 30 * SEC] }), TIMINGS).action).toBe('stay')
  })

  it('holds past a minute that came round twice until the last of them + 90 s, and parks 12 h out (Frame c9d6101)', () => {
    // Four old alarms a minute or two apart: the clock was set back and the
    // minute came round again. The hold runs past the last of them + 90 s.
    const base = NOW - 30 * SEC
    const setMs = [base, base + 15_200, base + 15_800, base + 20_700]
    const holding = decideNext(plan({ setMs }), TIMINGS)
    expect(holding).toMatchObject({ action: 'stay', parkMs: NOW + 12 * HOUR })
    // 91 s after the last alarm, the hold is over and nothing else is due: sleep.
    const later = base + 20_700 + 91 * SEC
    expect(decideNext(facts({ now: later, nextWakeIn: 7 * HOUR, setMs }), TIMINGS)).toMatchObject({ action: 'sleep', wakeAt: NOW + 7 * HOUR })
  })

  it('holds an old alarm 61-90 s past ringing until it rang + 90 s, not a minute (Frame c9d6101)', () => {
    // The old-alarm lookback must reach `hold.pastMs` (60 s) plus the tail, or
    // the hold ends a minute after the alarm and never covers the second
    // occurrence of a duplicated minute. The state still drops it at 60 s.
    const base = NOW - 30 * SEC
    const setMs = [base]
    const at = (offset: number) => facts({ now: base + offset * SEC, setMs, nextWakeIn: 7 * HOUR })
    expect(decideNext(at(59), TIMINGS).action).toBe('stay')
    expect(decideNext(at(61), TIMINGS).action).toBe('stay')
    expect(decideNext(at(89), TIMINGS).action).toBe('stay')
    expect(decideNext(at(91), TIMINGS).action).toBe('sleep')
  })

  it('holds to the later of two occurrences 11 min apart + 90 s, then sleeps (the clock shift)', () => {
    // The clock was set back ~11 min (17.11, 27.12): the same minute came round
    // again. The later occurrence is what the hold must cover, not the old one.
    const first = NOW - 12 * MIN
    const second = first + 11 * MIN
    const setMs = [first, second]
    const at = (offsetMs: number) => facts({ now: second + offsetMs, setMs, nextWakeIn: 7 * HOUR })
    // Before the later one: held for it, not stranded on the old alarm.
    expect(decideNext(at(-60 * SEC), TIMINGS).action).toBe('stay')
    // 89 s after the later one: still within its tail.
    expect(decideNext(at(89 * SEC), TIMINGS).action).toBe('stay')
    // 91 s after: the hold is over, and the old first one is long gone.
    expect(decideNext(at(91 * SEC), TIMINGS).action).toBe('sleep')
  })

  it('does not hold for the alarm the panel just woke at, whose value is early by the clock gain', () => {
    // A deep-sleep alarm is armed early and rings at the wake: its stored value
    // can be minutes ahead of now while it has already rung.
    expect(decideNext(plan({ setMs: [NOW + 1 * MIN], lastWakeAt: NOW - 1 * MIN, woken: true }), TIMINGS)).toMatchObject({ action: 'sleep', wakeAt: NOW + 7 * HOUR })
  })

  it('holds past the panel refresh minute the plan does not ride on', () => {
    const d = decideNext(plan({ refreshMs: at('2026-10-28T12:20') }), TIMINGS) // 10 min ahead
    expect(d).toMatchObject({ action: 'stay', parkMs: NOW + 12 * HOUR })
  })

  it('sleeps when the refresh minute is outside the window', () => {
    expect(decideNext(plan({ refreshMs: at('2026-10-28T12:35') }), TIMINGS)).toMatchObject({ action: 'sleep', wakeAt: NOW + 7 * HOUR })
  })

  it('sleeps when the plan rides on the refresh minute', () => {
    const d = decideNext(facts({ nextWakeIn: 10 * MIN, refreshMs: at('2026-10-28T12:20') }), TIMINGS)
    expect(d).toMatchObject({ action: 'sleep', wakeAt: at('2026-10-28T12:20') })
  })
})

describe('snapping the alarm onto Samsung refresh minute (Frame 98e80a)', () => {
  it('snaps an alarm within a minute of the refresh minute onto it, and then holds for nothing', () => {
    const d = decideNext(facts({ nextWakeIn: 10 * MIN + 30 * SEC, refreshMs: at('2026-10-28T12:20') }), TIMINGS)
    expect(d).toMatchObject({ action: 'sleep', wakeAt: at('2026-10-28T12:20') })
  })

  it('does not snap an alarm two minutes off, and holds for the refresh instead', () => {
    const d = decideNext(facts({ nextWakeIn: 10 * MIN + 2 * MIN, refreshMs: at('2026-10-28T12:20') }), TIMINGS)
    // 12:22: the refresh at 12:20 is two minutes off, so no snap — and the refresh minute is within the hold window, so it holds with the plan's own alarm unsnapped.
    expect(d).toMatchObject({ action: 'stay', alarms: [at('2026-10-28T12:22')] })
  })

  it('does not snap when the refresh minute is hours away, only within a minute of the alarm', () => {
    // The refresh at 19:00 is far from now; the alarm at 19:02 is two minutes off it, so it stays.
    const d = decideNext(facts({ nextWakeIn: 7 * HOUR + 2 * MIN, refreshMs: at('2026-10-28T19:00') }), TIMINGS)
    expect(d).toMatchObject({ action: 'sleep', wakeAt: at('2026-10-28T19:12') })
  })
})

describe('asSet: the plan moves onto the moment already standing (Frame _as_set)', () => {
  it('moves an alarm within a minute of a standing entry onto it', () => {
    expect(asSet([NOW + 3 * HOUR + 20 * SEC], [NOW + 3 * HOUR + 1000], TIMINGS.snap.sameMinuteMs)).toEqual([NOW + 3 * HOUR + 1000])
  })

  it('keeps the computed value when it is more than a minute from any standing entry', () => {
    expect(asSet([NOW + 3 * HOUR + 61 * SEC], [NOW + 3 * HOUR], TIMINGS.snap.sameMinuteMs)).toEqual([NOW + 3 * HOUR + 61 * SEC])
  })

  it('snaps at the 60 s edge and keeps a millisecond past it', () => {
    expect(asSet([NOW + 60 * SEC], [NOW], TIMINGS.snap.sameMinuteMs)).toEqual([NOW])
    expect(asSet([NOW + 60 * SEC + 1], [NOW], TIMINGS.snap.sameMinuteMs)).toEqual([NOW + 60 * SEC + 1])
  })

  it('snaps every alarm of the plan and keeps the order', () => {
    expect(asSet([NOW + 2 * HOUR + 30 * SEC, NOW + 5 * HOUR + 30 * SEC], [NOW + 2 * HOUR + 1000, NOW + 5 * HOUR], TIMINGS.snap.sameMinuteMs)).toEqual([NOW + 2 * HOUR + 1000, NOW + 5 * HOUR])
  })

  it('keeps the computed value when nothing is standing', () => {
    expect(asSet([NOW + 2 * HOUR], [], TIMINGS.snap.sameMinuteMs)).toEqual([NOW + 2 * HOUR])
  })
})

describe('the alarms tracked in the state', () => {
  const base = { asleep: false, wakeAt: null, wakes: [], standby: true, sleptAt: null, shown: 'abc', rebootFor: null, rebootTries: 0, rebootAt: null, setMs: [], refreshMs: null } as unknown as AppState

  it('a sleep stores the wake it rings at and the refresh it moves to', () => {
    const wakeAt = NOW + 2 * HOUR
    expect(withDecision(base, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW, TIMINGS)).toMatchObject({ setMs: [wakeAt], refreshMs: wakeAt })
  })

  it('a sleep keeps the older alarms still to ring and adds its wake', () => {
    const wakeAt = NOW + 2 * HOUR
    const d = withDecision({ ...base, setMs: [NOW + 5 * MIN] }, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW, TIMINGS)
    expect(d.setMs).toEqual([NOW + 5 * MIN, wakeAt])
  })

  it('a sleep drops what is past and keeps the ahead ones', () => {
    const wakeAt = NOW + 2 * HOUR
    const d = withDecision({ ...base, setMs: [NOW - 2 * MIN, NOW + 5 * MIN] }, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW, TIMINGS)
    expect(d.setMs).toEqual([NOW + 5 * MIN, wakeAt])
  })

  it('a sleep drops the alarm the panel just woke at, even though its value is ahead', () => {
    const wakeAt = NOW + 2 * HOUR
    const d = withDecision({ ...base, setMs: [NOW - 30 * SEC, NOW + 5 * MIN] }, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW, TIMINGS, NOW - 30 * SEC, true)
    expect(d.setMs).toEqual([NOW + 5 * MIN, wakeAt])
  })

  it('a stay keeps the older alarms still to ring and adds the plan', () => {
    const hold = { action: 'stay' as const, alarms: [NOW + 7 * HOUR], parkMs: NOW + 12 * HOUR }
    const d = withDecision(base, hold, NOW, TIMINGS)
    expect(d.setMs).toEqual([NOW + 7 * HOUR])
    expect(d.refreshMs).toBeNull() // a hold parks the refresh through the answer, not the plan
    const withOld = withDecision({ ...base, setMs: [NOW + 5 * MIN], refreshMs: NOW + 3 * HOUR }, hold, NOW, TIMINGS)
    expect(withOld.setMs).toEqual([NOW + 5 * MIN, NOW + 7 * HOUR])
    expect(withOld.refreshMs).toBe(NOW + 3 * HOUR)
  })

  it('drops what rang, and the alarm that just woke the panel', () => {
    const slept = withDecision(base, { action: 'sleep', wakeAt: NOW + 2 * HOUR, alarm: NOW + 2 * HOUR, standby: false }, NOW, TIMINGS)
    expect(withDecision(slept, { action: 'stay', alarms: [NOW + 9 * HOUR] }, NOW + 3 * HOUR, TIMINGS).setMs).toEqual([NOW + 9 * HOUR])
    // The one it woke at, a minute past, is gone even though its value was ahead.
    expect(withDecision(slept, { action: 'stay', alarms: [NOW + 9 * HOUR] }, NOW + 3 * HOUR, TIMINGS).setMs).toEqual([NOW + 9 * HOUR])
  })
})

describe('the answer on the wire', () => {
  const picture = { fileId: 'f1', title: 'T', url: 'u', redraw: false }
  const wire = (d: Decision) => toWire(d, picture, { code: 'c1', pollS: 10 })

  it('carries park_ms and refresh_ms on a hold stay', () => {
    expect(wire({ action: 'stay', alarms: [NOW + HOUR], parkMs: NOW + 12 * HOUR })).toMatchObject({ park_ms: NOW + 12 * HOUR, refresh_ms: NOW + 12 * HOUR, wake_ms: NOW + HOUR })
  })

  it('carries the alarm as refresh_ms on a sleep, and no park', () => {
    expect(wire({ action: 'sleep', wakeAt: NOW + 2 * HOUR, alarm: NOW + 2 * HOUR, standby: false })).toMatchObject({ wake_ms: NOW + 2 * HOUR, refresh_ms: NOW + 2 * HOUR, park_ms: null })
  })

  it('moves neither on a wait or a reboot', () => {
    expect(wire({ action: 'wait', waitS: 15, why: 'download' })).toMatchObject({ park_ms: null, refresh_ms: null })
    expect(wire({ action: 'reboot', version: '2.0.0', tries: 1 })).toMatchObject({ park_ms: null, refresh_ms: null })
  })
})
