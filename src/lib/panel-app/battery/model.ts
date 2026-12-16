import { toIso } from '../../time.js'
import { MAX_AHEAD_MS, nextOccurrence, PICTURE_TYPES, type Scheduler } from '../scheduler/model.js'

/*
 * How long the battery lasts, ported from Frame
 * (server/src/frame_server/battery.py): what each thing the panel does
 * costs, learnt from its readings on battery, and the days that leaves at
 * the scheduler set.
 *
 * The panel's day is a few kinds of activity: asleep with network standby on
 * (the scheduler's "wifi"), asleep with the Wi-Fi off ("deep"), awake, the
 * wakes themselves and the pictures it draws. The server follows them as they
 * happen (Activity) and notes the level next to their totals now and then
 * while on battery. Each reading says how much was used since the first one
 * of that stretch on battery, so a least-squares fit gives the cost of each.
 * It starts from the costs measured on Frame's EM32DX (PRIOR_MEAN), wide
 * enough for a few days of readings to move them, so there is an estimate
 * from the first minute and its range narrows as the readings come in.
 *
 * Unlike Frame there are no economy checks nor quiet hours: every wake runs
 * the app, and the scheduler's standby holds for the whole sleep.
 */

/** What is counted, in this order everywhere: hours asleep in the network, hours asleep without the Wi-Fi, hours awake, wakes, pictures drawn. */
export const FEATURES = ['standbyH', 'deepH', 'awakeH', 'wakes', 'changes'] as const
export type Feature = (typeof FEATURES)[number]
const K = FEATURES.length
/** Each feature's index in totals and costs: `totals[F.wakes]`. */
export const F = Object.fromEntries(FEATURES.map((f, i) => [f, i])) as { readonly [f in Feature]: number }
/**
 * The totals of FEATURES (hours, counts), or their costs (percent each), in
 * that order: an array for the arithmetic of the fit, named where it is read
 * (`F`) and built (`vector`).
 */
export type Totals = [standbyH: number, deepH: number, awakeH: number, wakes: number, changes: number]
/** Totals (or costs) with the features given, the others 0: `vector({ awakeH: 0.05, wakes: 1 })`. */
export function vector(parts: Partial<Record<Feature, number>>): Totals {
  return FEATURES.map((f) => parts[f] ?? 0) as Totals
}
/**
 * Their cost in percent, until the panel's own readings say otherwise, from
 * Frame's tests (2026-11-05, docs/EXPERIMENTS.md there): network standby
 * ~41 %/day (1.5-2 %/h on another EM32DX too); held awake ~6 %/h (E17,
 * 97 -> 58 % in ~6.5 h); a wake with its picture ~0.6 % (a night of eight,
 * 100 -> 95 %); Samsung's ~200 days at a change a day leaves ~0.5 %/day for
 * deep sleep. Wide on purpose.
 */
export const PRIOR_MEAN = vector({ standbyH: 1.7, deepH: 0.02, awakeH: 5.0, wakes: 0.3, changes: 0.15 })
export const PRIOR_SD = vector({ standbyH: 1.0, deepH: 0.03, awakeH: 3.0, wakes: 0.3, changes: 0.3 })
/** One reading: whole percent, and the level sags while the panel is awake. */
export const NOISE = 0.6
/**
 * A wake keeps the panel up from its first question to its sleep answer: as
 * measured on battery (the median of the last few), this long until there
 * are enough. Longer than LONGEST_WAKE: someone kept it up, not the wake's
 * own time.
 */
export const APP_AWAKE_MS = 3 * 60_000
export const MIN_WAKES_SEEN = 3
export const WAKES_KEPT = 30
export const LONGEST_WAKE_MS = 30 * 60_000
/** Wakes over the network for a changed scheduler: so many a day, as in the last two weeks (a burst within SEND_BURST is one wake). */
export const SENDS_FOR_MS = 14 * 86_400_000
export const SENDS_MIN_DAYS = 3
export const SEND_BURST_MS = 10 * 60_000
/** The last stretch on battery against what the costs say it should have used: a reading a day, at the wake, is ~24 h and a bit. */
export const CHECK_SPAN_MS = 30 * 3_600_000
export const CHECK_MIN_MS = 12 * 3_600_000
export const RECENT_FOR_MS = 7 * 86_400_000
/** A reading at most every half hour, kept when the level changed or every few hours (the first and the last of each level matter most). */
export const SAMPLE_EVERY_MS = 30 * 60_000
export const KEEP_EVERY_MS = 2 * 3_600_000
export const KEEP_RUNS_FOR_MS = 120 * 86_400_000
export const MAX_RUNS = 20
/** The level rose by more than this: charged in between. */
export const CHARGED = 2
/** How far ahead the scheduler is followed to count a typical day. */
export const PLAN_DAYS = 7

export type Mode = 'awake' | 'standby' | 'deep'
export type LineKind = 'standby' | 'deep' | 'changes' | 'wakes' | 'sends'

/** A reading on battery: when, the level, and the totals then (stored as such; read it with the helpers below). */
export type Reading = [seconds: number, level: number, ...totals: Totals]
/** A stretch on battery: its readings, oldest first. */
export type Run = Reading[]

/** What the panel does now, since when, and the totals so far. */
export interface Activity {
  mode: Mode | null
  since: string | null
  totals: Totals
  /** Awake after a wake on battery (not the charger): its minutes up count for the wakes. */
  woke: boolean
  wakeMinutes: number[]
  /** Wakes over the network for a changed scheduler (ISO times). */
  sent: string[]
  sentSince: string | null
}

/** What the battery log keeps per panel. */
export interface BatteryRecord {
  activity: Activity
  runs: Run[]
  /** The last run goes on. */
  open: boolean
  /** The last reading on battery (a row as in a run), also when it was not kept in the run. */
  last: Reading | null
}

export interface BatteryCosts {
  /** A day asleep in the network. */
  standbyPerDay: number
  /** A day asleep without the Wi-Fi. */
  deepPerDay: number
  /** A wake, with the time it keeps the panel up. */
  perWake: number
  /** Drawing a picture, on top of its wake. */
  perChange: number
  /** A change whole: its wake, the app up, the drawing. */
  perChangeWake: number
  /** How well each cost is known: 0 (still the assumption) to 1 (measured). */
  learnt: { standby: number; deep: number; wake: number; change: number }
  appAwakeMinutes: number
}

/** One thing in a day at the scheduler set: how many (hours for standby and deep), each costs, and in all (percent). */
export interface BatteryLine {
  kind: LineKind
  count: number
  each: number
  cost: number
}

export interface BatteryDay {
  standbyHours: number
  deepHours: number
  wakes: number
  changes: number
  sends: number
  /** What makes the day, most costly first. */
  lines: BatteryLine[]
}

/** The last stretch on battery: the percent used, and what the costs learnt say it should have been. */
export interface BatteryCheck {
  hours: number
  used: number
  expected: number
}

export interface BatteryEstimate {
  /** Percent a day at the scheduler set. */
  perDay: number
  /** Days left on battery (null on the charger), and on a full battery; with the low and high ends of the likely range. */
  days: number | null
  daysLow: number | null
  daysHigh: number | null
  fullDays: number
  fullDaysLow: number
  fullDaysHigh: number
  /** Hours on battery behind the costs. */
  hoursMeasured: number
  readings: number
  costs: BatteryCosts
  day: BatteryDay
  /**
   * Asleep, the panel reads nothing and its level stands still: the level now,
   * by what it has done since the last reading on battery (`readLevel` at
   * `readAt`) at the costs learnt. Null while that reading still holds.
   */
  level: number | null
  readLevel: number | null
  readAt: string | null
  /** The readings on battery of the last week. */
  recent: { at: string; level: number }[]
  check: BatteryCheck | null
}

// -- arithmetic ---------------------------------------------------------------

const zeros = (): Totals => vector({})
const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0)
const sub = (a: Totals, b: Totals): Totals => a.map((v, i) => v - b[i]!) as Totals
const add = (a: Totals, b: Totals): Totals => a.map((v, i) => v + b[i]!) as Totals
const scale = (a: Totals, f: number): Totals => a.map((v) => v * f) as Totals
const matVec = (m: number[][], v: number[]): Totals => m.map((row) => dot(row, v)) as Totals
const atLeastZero = (a: Totals): Totals => a.map((v) => Math.max(v, 0)) as Totals
const round = (v: number, digits: number): number => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

/** The inverse of a symmetric positive-definite matrix (Gauss-Jordan with partial pivoting). */
export function invert(m: number[][]): number[][] {
  const n = m.length
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r
    ;[a[col], a[pivot]] = [a[pivot]!, a[col]!]
    const p = a[col]![col]!
    for (let j = 0; j < 2 * n; j++) a[col]![j]! /= p
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = a[r]![col]!
      if (f !== 0) for (let j = 0; j < 2 * n; j++) a[r]![j]! -= f * a[col]![j]!
    }
  }
  return a.map((row) => row.slice(n))
}

const hours = (ms: number): number => Math.max(ms / 3_600_000, 0)

/** A reading's time (seconds since 1970), level and totals. */
const secondsOf = (r: Reading): number => r[0]
const levelOf = (r: Reading): number => r[1]
const totalsOf = (r: Reading): Totals => r.slice(2) as Totals

function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b)
  const middle = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[middle]! : (ordered[middle - 1]! + ordered[middle]!) / 2
}

// -- the activity -------------------------------------------------------------

export function newActivity(): Activity {
  return { mode: null, since: null, totals: zeros(), woke: false, wakeMinutes: [], sent: [], sentSince: null }
}

export function newRecord(): BatteryRecord {
  return { activity: newActivity(), runs: [], open: false, last: null }
}

/** The totals with the time in the current mode up to `now`. */
export function activityAt(a: Activity, now: number): Totals {
  const totals: Totals = [...a.totals]
  if (a.mode !== null && a.since !== null) {
    const index = { standby: F.standbyH, deep: F.deepH, awake: F.awakeH }[a.mode]
    totals[index]! += hours(now - Date.parse(a.since))
  }
  return totals
}

/**
 * The panel is now `mode`; whether that is news. A sleep ending in waking up
 * is a wake. A wake on battery that ends in a sleep tells how long a wake
 * lasts. A clock gone back: no time passed.
 */
export function changeMode(a: Activity, now: number, mode: Mode, onBattery: boolean): boolean {
  if (mode === a.mode) return false
  if (a.since !== null && now < Date.parse(a.since)) now = Date.parse(a.since)
  if (a.mode === 'awake' && a.woke && onBattery && a.since !== null) {
    const up = now - Date.parse(a.since)
    if (up > 0 && up <= LONGEST_WAKE_MS) a.wakeMinutes = [...a.wakeMinutes, round(up / 60_000, 2)].slice(-WAKES_KEPT)
  }
  a.totals = activityAt(a, now)
  const woke = mode === 'awake' && (a.mode === 'standby' || a.mode === 'deep')
  if (woke) a.totals[F.wakes]! += 1
  a.woke = woke && onBattery
  a.mode = mode
  a.since = toIso(now)
  return true
}

export function drew(a: Activity): void {
  a.totals[F.changes]! += 1
}

/** Hours a wake keeps the panel up, on battery. */
export function awakePerWake(a: Activity): number {
  if (a.wakeMinutes.length < MIN_WAKES_SEEN) return hours(APP_AWAKE_MS)
  return median(a.wakeMinutes) / 60
}

/** A wake over the network for a changed scheduler; a burst of them is one wake. */
export function noteSent(a: Activity, now: number): void {
  if (a.sentSince === null) a.sentSince = toIso(now)
  const last = a.sent.length ? Date.parse(a.sent[a.sent.length - 1]!) : null
  if (last !== null && now - last >= 0 && now - last < SEND_BURST_MS) return
  const oldest = now - SENDS_FOR_MS
  a.sent = [...a.sent.filter((s) => Date.parse(s) >= oldest), toIso(now)]
}

/** Wakes over the network for a changed scheduler a day, as in the last two weeks. */
export function sendsPerDay(a: Activity, now: number): number {
  if (a.sentSince === null) return 0
  const noted = now - Date.parse(a.sentSince)
  const days = Math.min(Math.max(hours(noted) / 24, SENDS_MIN_DAYS), SENDS_FOR_MS / 86_400_000)
  const oldest = now - SENDS_FOR_MS
  return a.sent.filter((s) => Date.parse(s) >= oldest).length / days
}

// -- the readings -------------------------------------------------------------

/**
 * A reading of the level; on the charger the run on battery ends. Whether the
 * record changed.
 */
export function noteLevel(rec: BatteryRecord, now: number, level: number, onBattery: boolean): boolean {
  if (!onBattery) {
    const changed = rec.open || rec.last !== null
    rec.last = null
    rec.open = false
    return changed
  }
  const t = now / 1000
  const row: Reading = [t, level, ...activityAt(rec.activity, now)]
  rec.last = row
  let run = rec.open ? rec.runs[rec.runs.length - 1] : undefined
  if (run && level > levelOf(run[run.length - 1]!) + CHARGED) run = undefined
  if (!run) {
    rec.runs.push([row])
    rec.open = true
  } else {
    const last = run[run.length - 1]!
    if (t - secondsOf(last) < SAMPLE_EVERY_MS / 1000) return true
    const before = run.length >= 2 ? run[run.length - 2]! : null
    const plateau = before !== null && levelOf(before) === levelOf(last) && levelOf(last) === level
    if (plateau && t - secondsOf(before) < KEEP_EVERY_MS / 1000) run[run.length - 1] = row
    else run.push(row)
  }
  const oldest = t - KEEP_RUNS_FOR_MS / 1000
  rec.runs = rec.runs.filter((r) => secondsOf(r[r.length - 1]!) >= oldest).slice(-MAX_RUNS)
  return true
}

/**
 * The run from its last reading of 100: off the charger the gauge holds 100
 * for a while (Frame 2026-11-14..16: 55 h asleep at 100, then 2 %/day), and
 * those hours taught deep sleep to cost nothing.
 */
export function offFull(run: Run): Run {
  let first = 0
  while (first + 1 < run.length && levelOf(run[first]!) >= 100 && levelOf(run[first + 1]!) >= 100) first++
  return run.slice(first)
}

export interface Fit {
  /** The costs: percent per hour (the sleeps, awake), per wake and per picture drawn. */
  mean: Totals
  cov: number[][]
  hours: number
  readings: number
}

/**
 * The costs from the readings, starting from PRIOR_MEAN.
 *
 * In a run reading `i` gives `y_i = L_0 - L_i` for the totals
 * `x_i = F_i - F_0`. All share the first reading's error, so the noise is
 * `NOISE² (I + 11')`, whose inverse is `(I - 11'/(n+1)) / NOISE²`; with it
 * `x'Wx = (x'x - (x'1)(1'x)/(n+1)) / NOISE²` and likewise `x'Wy`.
 */
export function fit(runs: Run[]): Fit {
  const precision = PRIOR_SD.map((sd, i) => zeros().map((_, j) => (i === j ? 1 / sd ** 2 : 0)))
  const target = PRIOR_MEAN.map((m, i) => m / PRIOR_SD[i]! ** 2)
  const w = 1 / NOISE ** 2
  let measured = 0
  let readings = 0
  for (const run of runs.map(offFull)) {
    if (run.length < 2) continue
    const first = run[0]!
    const rest = run.slice(1)
    const y = rest.map((r) => levelOf(first) - levelOf(r))
    const x = rest.map((r) => sub(totalsOf(r), totalsOf(first)))
    const n = y.length
    const sx = x.reduce(add, zeros())
    const sy = y.reduce((s, v) => s + v, 0)
    for (let a = 0; a < K; a++) {
      for (let b = 0; b < K; b++) {
        const xx = x.reduce((s, row) => s + row[a]! * row[b]!, 0)
        precision[a]![b]! += (xx - (sx[a]! * sx[b]!) / (n + 1)) * w
      }
      const xy = x.reduce((s, row, i) => s + row[a]! * y[i]!, 0)
      target[a]! += (xy - (sx[a]! * sy) / (n + 1)) * w
    }
    const lastX = x[n - 1]!
    measured += lastX[F.standbyH]! + lastX[F.deepH]! + lastX[F.awakeH]!
    readings += n + 1
  }
  const cov = invert(precision)
  const mean = atLeastZero(matVec(cov, target))
  return { mean, cov, hours: measured, readings }
}

/**
 * The last reading on battery and the percent used since, by what the panel
 * has done meanwhile at the costs `mean`; only while it sleeps, when nothing
 * new is read.
 */
export function sinceReading(rec: BatteryRecord, now: number, mean: Totals): { last: Reading; used: number } | null {
  const last = rec.last
  if (last === null || now / 1000 < secondsOf(last)) return null
  if (rec.activity.mode !== 'standby' && rec.activity.mode !== 'deep') return null // awake, the panel reads its battery itself
  const done = atLeastZero(sub(activityAt(rec.activity, now), totalsOf(last)))
  return { last, used: dot(done, mean) }
}

/** The readings on battery of the last week, oldest first. */
export function recent(rec: BatteryRecord, now: number): { at: string; level: number }[] {
  const oldest = (now - RECENT_FOR_MS) / 1000
  return rec.runs.flatMap((run) => run.filter((r) => secondsOf(r) >= oldest).map((r) => ({ at: toIso(secondsOf(r) * 1000), level: Math.trunc(levelOf(r)) })))
}

/** The last day of the latest run on battery: the percent it used against what the costs `mean` make of what the panel did. */
export function check(rec: BatteryRecord, mean: Totals): BatteryCheck | null {
  if (!rec.runs.length) return null
  const run = offFull(rec.runs[rec.runs.length - 1]!)
  const last = run[run.length - 1]!
  const start = run.find((r) => secondsOf(last) - secondsOf(r) <= CHECK_SPAN_MS / 1000)
  if (!start || secondsOf(last) - secondsOf(start) < CHECK_MIN_MS / 1000) return null
  const done = atLeastZero(sub(totalsOf(last), totalsOf(start)))
  return {
    hours: round((secondsOf(last) - secondsOf(start)) / 3600, 1),
    used: round(levelOf(start) - levelOf(last), 1),
    expected: round(dot(done, mean), 1),
  }
}

// -- a day at the scheduler ---------------------------------------------------

/** A day on battery at the scheduler set, by what makes it: each a day's totals of FEATURES, and how many. */
export interface DayPlan {
  standbyHours: number
  deepHours: number
  changes: number
  change: Totals
  /** Wakes that draw nothing new (wake entries, or the alarm a week ahead at most). */
  wakes: number
  wake: Totals
  sends: number
  send: Totals
}

export function planTotals(plan: DayPlan): Totals {
  return [plan.change, plan.wake, plan.send].reduce(add, vector({ standbyH: plan.standbyHours, deepH: plan.deepHours }))
}

export function planLines(plan: DayPlan, mean: Totals): BatteryLine[] {
  const line = (kind: LineKind, count: number, part: Totals | number): BatteryLine => {
    const cost = Array.isArray(part) ? dot(part, mean) : part
    return { kind, count: round(count, 2), each: round(count ? cost / count : 0, 3), cost: round(cost, 2) }
  }
  return [
    line('standby', plan.standbyHours, plan.standbyHours * mean[F.standbyH]),
    line('deep', plan.deepHours, plan.deepHours * mean[F.deepH]),
    line('changes', plan.changes, plan.change),
    line('wakes', plan.wakes, plan.wake),
    line('sends', plan.sends, plan.send),
  ]
    .filter((l) => l.count > 0)
    .sort((a, b) => b.cost - a.cost)
}

/**
 * A day on battery at `scheduler`, averaged over the next PLAN_DAYS: the
 * wakes its entries set and the sleep between them, in the network or with
 * the Wi-Fi off as its standby says. Each wake runs the app (`awakePerWake`
 * hours up); an image or url entry also draws. Wakes over the network for a
 * changed scheduler (`sendsPerDay`) come out of network standby: each wakes
 * the panel and draws. With the Wi-Fi off a change waits for the next wake:
 * nothing more.
 */
export function dayPlan(scheduler: Scheduler, now: number, awakePerWake: number, sendsPerDay = 0): DayPlan {
  const end = now + PLAN_DAYS * 86_400_000
  const deep = scheduler.standby === 'deep'
  let t = now
  let asleep = 0
  let changes = 0
  let wakes = 0
  let change = zeros()
  let wake = zeros()
  while (t < end) {
    const until = Math.min(t + MAX_AHEAD_MS, end)
    const next = nextOccurrence(scheduler, t, until)
    const at = next ? next.at : t + MAX_AHEAD_MS
    asleep += hours(Math.min(at, end) - t)
    if (at >= end) break
    if (next && (PICTURE_TYPES as readonly string[]).includes(next.entry.type)) {
      changes++
      change = add(change, vector({ awakeH: awakePerWake, wakes: 1, changes: 1 }))
    } else {
      wakes++
      wake = add(wake, vector({ awakeH: awakePerWake, wakes: 1 }))
    }
    t = at + awakePerWake * 3_600_000
  }
  const days = PLAN_DAYS
  const plan: DayPlan = {
    standbyHours: deep ? 0 : asleep / days,
    deepHours: deep ? asleep / days : 0,
    changes: changes / days,
    change: scale(change, 1 / days),
    wakes: wakes / days,
    wake: scale(wake, 1 / days),
    sends: 0,
    send: zeros(),
  }
  if (sendsPerDay > 0 && !deep) {
    // Up instead of asleep in the network.
    plan.sends = sendsPerDay
    plan.send = scale(vector({ standbyH: -awakePerWake, awakeH: awakePerWake, wakes: 1, changes: 1 }), sendsPerDay)
  }
  return plan
}

// -- the estimate -------------------------------------------------------------

/**
 * The days `level` lasts at `plan` (a day at the scheduler). A level that
 * stood still since the last reading on battery (the panel asleep) gives way
 * to the level estimated for `now`. `model`: the fit of `rec.runs`.
 */
export function estimate(rec: BatteryRecord, model: Fit, level: number | null, onBattery: boolean, plan: DayPlan, now: number): BatteryEstimate {
  const { mean, cov } = model
  let guess: number | null = null
  const reading = onBattery ? sinceReading(rec, now, mean) : null
  if (reading) {
    const estimated = Math.max(Math.floor(levelOf(reading.last) - reading.used + 0.5), 0)
    if (estimated < levelOf(reading.last)) guess = estimated
  }
  const day = planTotals(plan)
  const perDay = Math.max(dot(day, mean), 0.01)
  const spread = 1.28 * Math.sqrt(Math.max(dot(day, matVec(cov, day)), 0)) // 80 % of the likely range
  const lowRate = Math.max(perDay - spread, perDay / 4)
  const highRate = perDay + spread
  /** The days `percent` lasts: likely, and the short and long ends of the range. */
  const lasts = (percent: number) => ({ likely: round(percent / perDay, 1), low: round(percent / highRate, 1), high: round(percent / lowRate, 1) })
  const full = lasts(100)
  const nowLevel = guess ?? level
  const left = onBattery && nowLevel !== null ? lasts(nowLevel) : null
  const appAwake = awakePerWake(rec.activity)
  const perWake = mean[F.wakes] + mean[F.awakeH] * appAwake
  /** How far the readings narrowed each cost from the prior: 0 assumed, 1 measured. */
  const learnt = cov.map((row, i) => 1 - Math.sqrt(row[i]!) / PRIOR_SD[i]!) as Totals
  return {
    perDay: round(perDay, 2),
    days: left?.likely ?? null,
    daysLow: left?.low ?? null,
    daysHigh: left?.high ?? null,
    fullDays: full.likely,
    fullDaysLow: full.low,
    fullDaysHigh: full.high,
    hoursMeasured: round(model.hours, 1),
    readings: model.readings,
    costs: {
      standbyPerDay: round(mean[F.standbyH] * 24, 2),
      deepPerDay: round(mean[F.deepH] * 24, 2),
      perWake: round(perWake, 3),
      perChange: round(mean[F.changes], 3),
      perChangeWake: round(perWake + mean[F.changes], 3),
      learnt: {
        standby: round(learnt[F.standbyH], 2),
        deep: round(learnt[F.deepH], 2),
        // A wake: its own cost, or the time it keeps the panel up.
        wake: round(Math.max(learnt[F.awakeH], learnt[F.wakes]), 2),
        change: round(learnt[F.changes], 2),
      },
      appAwakeMinutes: round(appAwake * 60, 1),
    },
    day: {
      standbyHours: round(plan.standbyHours, 1),
      deepHours: round(plan.deepHours, 1),
      wakes: round(plan.wakes, 2),
      changes: round(plan.changes, 2),
      sends: round(plan.sends, 2),
      lines: planLines(plan, mean),
    },
    level: guess,
    readLevel: guess !== null && reading ? Math.trunc(levelOf(reading.last)) : null,
    readAt: guess !== null && reading ? toIso(secondsOf(reading.last) * 1000) : null,
    recent: recent(rec, now),
    check: check(rec, mean),
  }
}
