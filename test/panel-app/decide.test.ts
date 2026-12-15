import { describe, expect, it } from 'vitest'
import type { AppState } from '../../src/lib/api-schemas.js'
import { type Decision, decideNext, type Facts, withDecision, withHello } from '../../src/lib/panel-app/decide.js'
import { DEFAULT_PRESENTATION } from '../../src/lib/panel-app/presentation.js'
import type { Scheduler, Standby } from '../../src/lib/panel-app/scheduler.js'
import { TIMINGS } from '../../src/lib/panel-app/timings.js'
import { toIso } from '../../src/lib/time.js'
import { at } from '../helpers/time.js'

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
  entries: [{ id: 1, type: 'image', cron: '0 19 * * *', image: 'evening', url: null, ...DEFAULT_PRESENTATION, setAt: null, takenAt: null }],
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

  it('sleeps: until when, with which standby, since now', () => {
    const wakeAt = NOW + 2 * HOUR
    expect(withDecision(state, { action: 'sleep', wakeAt, alarm: wakeAt, standby: false }, NOW)).toMatchObject({
      asleep: true,
      wakeAt: toIso(wakeAt),
      wakes: [toIso(wakeAt)],
      standby: false,
      sleptAt: toIso(NOW),
    })
  })

  it('reboots: back in a minute, the screen drawn over', () => {
    expect(withDecision(state, { action: 'reboot', version: '1.0.4', tries: 2 }, NOW)).toMatchObject({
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
    expect(withDecision(state, { action: 'stay', alarms: [NOW + HOUR] }, NOW)).toEqual({ ...state, wakes: [toIso(NOW + HOUR)] })
    expect(withDecision(state, { action: 'wait', waitS: 15, why: 'download' }, NOW)).toBe(state)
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
