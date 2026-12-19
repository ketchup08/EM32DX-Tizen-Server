import { describe, expect, it } from 'vitest'
import {
  activityAt,
  awakePerWake,
  type BatteryRecord,
  changeMode,
  check,
  dayPlan,
  drew,
  estimate,
  F,
  fit,
  invert,
  type Mode,
  newRecord,
  noteLevel,
  noteSent,
  offFull,
  planTotals,
  type Run,
  sendsPerDay,
  vector,
} from '../../../src/lib/panel-app/battery/model.js'
import type { EntryType, Scheduler, Standby } from '../../../src/lib/panel-app/scheduler/model.js'

/*
 * Ported from Frame's tests (server/tests/test_battery.py), without what this
 * project does not have (economy checks, quiet hours, a rest, off).
 */

/** 06:00 in Warsaw: an hour before the daily entries, so a week counts seven of them. */
const START = Date.parse('2026-10-28T05:00:00Z')
const later = (ms: number, from = START) => from + ms
const MIN = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000
const iso = (d: number) => new Date(d).toISOString().replace('.000', '')

const entry = (type: EntryType, cron: string) => ({
  id: 0,
  type,
  cron,
  image: type === 'image' ? 'abcdef0123456789' : null,
  url: null,
  playlist: null,
  options: {},
  setAt: null,
  takenAt: null,
})
const scheduler = (standby: Standby, ...entries: [EntryType, string][]): Scheduler => ({ standby, entries: entries.map(([t, c]) => entry(t, c)) })
/** A change every morning at 07:00 (Frame's default schedule). */
const DAILY = (standby: Standby = 'wifi') => scheduler(standby, ['image', '0 7 * * *'])

/** Frame's BatteryLog(None): the record in memory. */
class Log {
  rec: BatteryRecord = newRecord()
  track(t: number, mode: Mode, onBattery = true) {
    changeMode(this.rec.activity, t, mode, onBattery)
  }
  drew() {
    drew(this.rec.activity)
  }
  note(t: number, level: number, onBattery: boolean) {
    noteLevel(this.rec, t, level, onBattery)
  }
  plan(s: Scheduler, now = START) {
    return dayPlan(s, now, awakePerWake(this.rec.activity))
  }
  estimate(level: number, onBattery: boolean, s: Scheduler, now = START) {
    return estimate(this.rec, fit(this.rec.runs), level, onBattery, this.plan(s, now), now)
  }
}

describe('a day at the scheduler', () => {
  it('counts its changes, wakes and the sleep between them', () => {
    const awake = 0.05
    const s = scheduler('deep', ['image', '0 7 * * *'], ['wake', '0 19 * * *'])
    const deep = planTotals(dayPlan(s, START, awake))
    expect(deep[F.wakes]).toBeCloseTo(2, 1)
    expect(deep[F.changes]).toBeCloseTo(1, 1)
    expect(deep[F.standbyH]).toBe(0)
    expect(deep[F.deepH]).toBeCloseTo(24 - 2 * awake, 1)
    expect(deep[F.awakeH]).toBeCloseTo(2 * awake, 2)
    const wifi = planTotals(dayPlan({ ...s, standby: 'wifi' }, START, awake))
    expect(wifi[F.deepH]).toBe(0)
    expect(wifi[F.standbyH]).toBeCloseTo(24 - 2 * awake, 1)
  })

  it('without entries wakes once in the alarm’s week', () => {
    const plan = dayPlan(scheduler('deep'), START, 0.05)
    expect(plan.wakes).toBeCloseTo(1 / 7, 2)
    expect(plan.changes).toBe(0)
  })

  it('adds the wakes over the network for a changed scheduler, only with the Wi-Fi on', () => {
    const plain = dayPlan(DAILY('wifi'), START, 0.05)
    const sent = dayPlan(DAILY('wifi'), START, 0.05, 2)
    expect(sent.sends).toBe(2)
    expect(planTotals(sent)[F.wakes]).toBeCloseTo(planTotals(plain)[F.wakes] + 2)
    expect(planTotals(sent)[F.changes]).toBeCloseTo(planTotals(plain)[F.changes] + 2)
    expect(planTotals(sent)[F.standbyH]).toBeCloseTo(planTotals(plain)[F.standbyH] - 2 * 0.05)
    // With the Wi-Fi off the change waits for the next wake: nothing more.
    expect(dayPlan(DAILY('deep'), START, 0.05, 2).sends).toBe(0)
  })
})

describe('the activity', () => {
  it('times a wake as long as on battery', () => {
    // Hours on the charger and a panel kept up on purpose say nothing about how long a wake keeps it up.
    const log = new Log()
    let t = START
    log.track(t, 'awake', false)
    t = later(10 * HOUR, t)
    for (const minutes of [2.5, 3.5, 3.0, 25.0, 45.0]) {
      log.track(t, 'deep')
      t = later(HOUR, t)
      log.track(t, 'awake')
      t = later(minutes * MIN, t)
    }
    log.track(t, 'deep')
    // 45 minutes is someone keeping it up: left out; the median of the rest.
    expect(log.rec.activity.wakeMinutes).toEqual([2.5, 3.5, 3.0, 25.0])
    expect(awakePerWake(log.rec.activity)).toBeCloseTo(3.25 / 60)
  })

  it('counts the wakes over the network a day, a burst as one', () => {
    const log = new Log()
    for (const minutes of [0, 3, 60, 24 * 60]) noteSent(log.rec.activity, later(minutes * MIN))
    // Three wakes, counted over at least three days.
    expect(sendsPerDay(log.rec.activity, later(DAY + HOUR))).toBeCloseTo(1.0)
    expect(sendsPerDay(log.rec.activity, later(6 * DAY))).toBeCloseTo(0.5)
    expect(sendsPerDay(log.rec.activity, later(20 * DAY))).toBe(0)
  })

  it('counts wakes and pictures', () => {
    const log = new Log()
    log.track(START, 'awake')
    log.track(later(2 * MIN), 'deep')
    log.track(later(4 * HOUR), 'awake')
    log.drew()
    const totals = activityAt(log.rec.activity, later(4 * HOUR + 3 * MIN))
    expect(totals[F.deepH]).toBeCloseTo(4 - 2 / 60)
    expect(totals[F.awakeH]).toBeCloseTo(5 / 60)
    expect(totals[F.wakes]).toBe(1)
    expect(totals[F.changes]).toBe(1)
  })

  it('takes a clock gone back as no time passed', () => {
    const log = new Log()
    log.track(START, 'deep')
    log.track(later(-HOUR), 'awake')
    expect(log.rec.activity.since).toBe(iso(START))
    expect(activityAt(log.rec.activity, START)[F.deepH]).toBe(0)
  })
})

describe('the readings', () => {
  it('keep the first and last of a level, and start a new run after charging', () => {
    const log = new Log()
    log.track(START, 'standby')
    for (const [minutes, level] of [
      [0, 90],
      [20, 90],
      [40, 90],
      [80, 90],
      [120, 89],
    ] as const)
      log.note(later(minutes * MIN), level, true)
    expect(log.rec.runs.at(-1)!.map(([, level]) => level)).toEqual([90, 90, 89])
    const [seconds] = log.rec.runs.at(-1)![1]!
    expect(seconds).toBe(later(80 * MIN) / 1000)
    log.note(later(3 * HOUR), 95, true) // charged in between
    expect(log.rec.runs).toHaveLength(2)
    log.note(later(4 * HOUR), 100, false)
    log.note(later(5 * HOUR), 100, true)
    expect(log.rec.runs).toHaveLength(3)
  })

  it('hours at full off the charger teach nothing', () => {
    // Frame 2026-11-14..19: off the charger the gauge held 100 for 55 h asleep, then 100 -> 92 in three days
    // at one change a day. Those hours made deep sleep free; from the last 100 it is about 2 %/day.
    const full: Run = [
      [0, 100, 0, 0, 0, 0, 0],
      [86400, 100, 0, 24, 0.04, 1, 1],
      [172800, 100, 0, 48, 0.08, 2, 2],
    ]
    expect(offFull(full)).toEqual(full.slice(2))
    expect(offFull(full.slice(0, 1))).toEqual(full.slice(0, 1))
    const days: Run = [1, 2, 3, 4].map((d) => [86400 * (2 + d), 100 - 2 * d, 0, 48 + 24 * d, 0.08 + 0.04 * d, 2 + d, 2 + d])
    const rec = { ...newRecord(), runs: [[...full, ...days]] }
    const { mean } = fit(rec.runs)
    expect(mean[F.deepH] * 24 + mean[F.wakes] + mean[F.changes]).toBeCloseTo(2.0, 0)
    const c = check(rec, mean)!
    expect(c.used).toBe(2)
    expect(Math.abs(c.expected - 2)).toBeLessThan(0.4)
  })

  it('checks a reading a day, a few seconds over 24 h apart', () => {
    const run: Run = [
      [0, 94, 0, 0, 0, 0, 0],
      [86404, 92, 0, 24, 0.04, 1, 1],
    ]
    const costs = vector({ standbyH: 1.7, deepH: 0.05, awakeH: 5.0, wakes: 0.02, changes: 0.85 })
    expect(check({ ...newRecord(), runs: [run] }, costs)).toMatchObject({ hours: 24, used: 2 })
  })
})

describe('the estimate', () => {
  it('learns the costs, and the range narrows', () => {
    // Days in the network and days with the Wi-Fi off apart: standby and a picture each get their own cost.
    const truth = { standby: 0.8, deep: 0.004, awake: 5.0, wake: 0.05, change: 0.4 }
    const log = new Log()
    let t = START
    let used = 0
    log.track(t, 'awake')
    log.note(t, 100, true)
    const first = log.estimate(100, true, DAILY())
    for (let day = 0; day < 10 && used <= 80; day++) {
      const mode = day % 2 ? 'standby' : 'deep'
      for (let i = 0; i < 4; i++) {
        log.track(t, mode)
        t = later(5 * HOUR + 57 * MIN, t)
        used += truth[mode] * (5 + 57 / 60)
        log.track(t, 'awake')
        t = later(3 * MIN, t)
        used += truth.wake + (truth.awake * 3) / 60
        log.drew()
        used += truth.change
        log.note(t, Math.floor(100 - used), true)
      }
    }
    const last = log.estimate(Math.floor(100 - used), true, DAILY())
    expect(last.costs.standbyPerDay / (24 * truth.standby)).toBeGreaterThan(0.8)
    expect(last.costs.standbyPerDay / (24 * truth.standby)).toBeLessThan(1.2)
    expect(last.costs.learnt.standby).toBeGreaterThan(0.8)
    expect(first.fullDaysHigh - first.fullDaysLow).toBeGreaterThan(3 * (last.fullDaysHigh - last.fullDaysLow))
    expect(last.readings).toBeGreaterThan(20)
  })

  it('estimates the level asleep from the last reading', () => {
    // The panel reads nothing asleep: the level goes down by what it does meanwhile, and a new reading takes over.
    const log = new Log()
    log.track(START, 'awake')
    log.note(START, 80, true)
    log.track(later(2 * MIN), 'standby')
    const soon = log.estimate(80, true, DAILY(), later(5 * MIN))
    expect(soon.level).toBeNull()
    expect(soon.readLevel).toBeNull()
    const then = later(8 * HOUR + 2 * MIN)
    const asleep = log.estimate(80, true, DAILY(), then)
    const standby = asleep.costs.standbyPerDay / 24
    const awake = (5.0 * 2) / 60 // the prior, two minutes
    expect(asleep.level).toBe(Math.floor(80 - 8 * standby - awake + 0.5))
    expect(asleep.readLevel).toBe(80)
    expect(asleep.readAt).toBe(iso(START))
    expect(asleep.days).toBeCloseTo(asleep.level! / asleep.perDay, 1)
    // Awake again: its own reading, nothing to estimate.
    log.track(then, 'awake')
    log.note(then, 70, true)
    expect(log.estimate(70, true, DAILY(), then).level).toBeNull()
    // On the charger: never.
    log.track(later(3 * MIN, then), 'standby')
    log.note(later(3 * MIN, then), 70, false)
    expect(log.estimate(70, false, DAILY(), later(8 * HOUR, then))).toMatchObject({ level: null, days: null })
  })

  it('holds the reading while awake', () => {
    // Thought awake, the panel reads its own battery: no estimate, even when last heard from long ago.
    const log = new Log()
    log.track(START, 'awake')
    log.note(START, 80, true)
    expect(log.estimate(80, true, DAILY(), later(5 * DAY)).level).toBeNull()
  })

  it('checks the last day against the costs', () => {
    const log = new Log()
    let t = START
    log.track(t, 'awake')
    log.note(t, 90, true)
    let level = 90
    for (let i = 0; i < 12; i++) {
      log.track(t, 'deep')
      t = later(2 * HOUR, t)
      log.track(t, 'awake')
      t = later(3 * MIN, t)
      log.drew()
      level -= 0.7
      log.note(t, Math.floor(level), true)
    }
    const e = log.estimate(Math.floor(level), true, DAILY('deep'), t)
    expect(e.check).not.toBeNull()
    expect(e.check!.hours).toBeGreaterThanOrEqual(12)
    expect(Math.abs(e.check!.used - 8)).toBeLessThanOrEqual(1)
    expect(e.check!.expected).toBeGreaterThan(0)
    expect(e.recent[0]).toEqual({ at: iso(START), level: 90 })
  })

  it('starts from the assumptions: a change a day lasts weeks with the Wi-Fi off, days with it on', () => {
    const log = new Log()
    const deep = log.estimate(100, true, DAILY('deep'))
    // 24 h × 0.02 + a wake (0.3 + 3 min at 5 %/h) + a picture 0.15.
    expect(deep.perDay).toBeCloseTo(0.02 * 24 + 0.3 + 0.25 + 0.15, 1)
    expect(deep.fullDays).toBeGreaterThan(60)
    expect(deep.day.lines.map((l) => l.kind)).toEqual(['changes', 'deep'])
    expect(deep.day.lines[0]!.each).toBeCloseTo(deep.costs.perChangeWake, 2)
    const wifi = log.estimate(100, true, DAILY('wifi'))
    expect(wifi.day.lines[0]!.kind).toBe('standby')
    expect(wifi.fullDays).toBeLessThan(4)
    expect(Object.values(wifi.costs.learnt).every((v) => Math.abs(v) < 1e-9)).toBe(true)
  })
})

it('inverts a matrix', () => {
  const m = [
    [4, 1, 0],
    [1, 3, 1],
    [0, 1, 2],
  ]
  const inv = invert(m)
  const product = m.map((row) => inv[0]!.map((_, j) => row.reduce((s, v, k) => s + v * inv[k]![j]!, 0)))
  product.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 10)))
})
