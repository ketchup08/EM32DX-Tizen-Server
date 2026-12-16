import type { AppState } from '../../api-schemas.js'
import { toIso } from '../../time.js'
import type { Hello } from '../protocol/hello.js'
import type { Scheduler } from '../scheduler/model.js'
import { earlyMs, type Timeline, wakeAfter } from '../scheduler/timeline.js'
import type { Timings } from '../timings.js'

/*
 * What the app does next when it asks: Frame's rules (reboot for a new
 * package, stay on the charger with spare alarms, wait for a download or an
 * entry too close to sleep for, else sleep until the next wake), decided from
 * plain facts. Pure: no database, no clock. AppConversation.answer gathers the
 * facts and applies the decision.
 */

/** What the decision is made from. */
export interface Facts {
  now: number
  /** The package version the app runs (the hello's `build`), undefined when it did not say. */
  build: string | undefined
  /** The package version the server offers, null before there is a package. */
  offered: string | null
  /** On the charger: as said now, else as said last; null when never said. */
  charging: boolean | null
  /** The scheduler the panel follows. */
  scheduler: Scheduler
  /** The scheduler evaluated for this question (timeline.ts). */
  timeline: Timeline
  /** A url entry's picture is on its way. */
  downloading: boolean
  /** The reboots so far: for which version, how many, the last one (ms). */
  reboot: { for: string | null; tries: number; at: number | null }
  /** The panel's clock: what it gains (a fraction, null before it is learned), when the app last set it right (ms). */
  clock: { gain: number | null; setAt: number | null }
}

/** What the app does next (protocol/answer.ts writes it out). */
export type Decision =
  /** Restart the panel so the launcher installs `version`; the `tries`th reboot for it. */
  | { action: 'reboot'; version: string; tries: number }
  /** Stay up on the charger; `alarms` (ms): set should the panel go to sleep by itself. */
  | { action: 'stay'; alarms: number[] }
  /** Draw what there is and ask again in `waitS`: a download is on its way, or the next entry is too close to sleep for. */
  | { action: 'wait'; waitS: number; why: 'download' | 'entry-soon' }
  /** Sleep until `wakeAt`; the alarm rings at `alarm` by the panel's clock; network standby kept or not. */
  | { action: 'sleep'; wakeAt: number; alarm: number; standby: boolean }

export function decideNext(f: Facts, t: Timings): Decision {
  if (f.offered && f.build && f.build !== f.offered && rebootDue(f.reboot, f.offered, f.now, t)) {
    return { action: 'reboot', version: f.offered, tries: f.reboot.for === f.offered ? f.reboot.tries + 1 : 1 }
  }
  if (f.charging === true) return { action: 'stay', alarms: spareAlarms(f.scheduler, f.now, t) }
  // A url entry's picture is still on its way: draw what there is, and ask again for it.
  if (f.downloading) return { action: 'wait', waitS: t.answer.retryS, why: 'download' }
  // It skips an entry within the early window only when its picture is the one going up (timeline.ts).
  const wake = f.timeline.nextWake
  if (wake - f.now < t.sleep.minMs) {
    // Too close to sleep for: stay up for it.
    return { action: 'wait', waitS: Math.min(60, Math.max(t.answer.retryS, Math.floor((wake - f.now) / 1000))), why: 'entry-soon' }
  }
  // One alarm: the app starts itself at it (its Tizen alarm), so every wake runs the app.
  const deep = f.scheduler.standby === 'deep'
  return { action: 'sleep', wakeAt: wake, alarm: deep ? alarmOnPanel(f.clock, wake, f.now, t) : wake, standby: !deep }
}

/**
 * The state as the app asks: it runs and is awake, and what it read of the
 * panel. What it did not say this time (it could not read it) stays as it
 * was last.
 */
export function withHello(state: AppState, hello: Hello, now: number): AppState {
  return {
    ...state,
    active: true,
    seenAt: toIso(now),
    asleep: false,
    build: hello.build || state.build,
    code: hello.code || state.code,
    screen: hello.screen || state.screen,
    battery: hello.battery ?? state.battery,
    charging: hello.charging ?? state.charging,
    shown: hello.shown === undefined ? state.shown : hello.shown || null,
  }
}

/** The state that goes with the decision. */
export function withDecision(state: AppState, d: Decision, now: number): AppState {
  switch (d.action) {
    case 'reboot':
      return {
        ...state,
        rebootTries: d.tries,
        rebootFor: d.version,
        rebootAt: toIso(now),
        // Back in a minute; the launcher installs the package at the boot but does not start the
        // app (Frame, E16): the supervisor does, as after an alarm.
        asleep: true,
        wakeAt: toIso(now),
        wakes: [toIso(now)],
        shown: null, // the boot and the install draw over it
      }
    case 'stay':
      // The alarms set should the panel go to sleep by itself (unplugged, or its auto sleep).
      return { ...state, wakes: d.alarms.map((a) => toIso(a)) }
    case 'wait':
      return state
    case 'sleep':
      return { ...state, asleep: true, wakeAt: toIso(d.wakeAt), wakes: [toIso(d.wakeAt)], standby: d.standby, sleptAt: toIso(now) }
    default:
      return d satisfies never
  }
}

/**
 * Reboot for `version`: once, and again `reboot.retryMs` later while the app
 * still runs the older one, at most `reboot.tries` times, so a package that
 * does not install cannot keep the panel rebooting.
 */
function rebootDue(reboot: Facts['reboot'], version: string, now: number, t: Timings): boolean {
  if (reboot.for !== version) return true
  if (reboot.tries >= t.reboot.tries || reboot.at === null) return false
  return now - reboot.at >= t.reboot.retryMs
}

/**
 * The spare alarms the app on the charger keeps set, so that unplugged
 * (it then sleeps at once, with the Wi-Fi off) it still wakes: its next
 * wake at least `spare.leadMs` ahead, and in Wi-Fi sleep also the next
 * `spare.count` half hours. Charging is no reason for the panel to stay up
 * either: woken by an alarm or Samsung's screen refresh, it goes back to
 * sleep (Wi-Fi off) after its auto sleep time on the charger too, and
 * without its next wake among the alarms an entry came at the next half
 * hour (2026-12-14: 19:45 shown at 20:00).
 */
function spareAlarms(scheduler: Scheduler, now: number, t: Timings): number[] {
  const wake = wakeAfter(scheduler, now, earlyMs(scheduler.standby, t.sleep))
  const next = wake - now >= t.spare.leadMs ? [wake] : []
  if (scheduler.standby === 'deep') return next
  const step = t.spare.everyMs / 1000
  const first = Math.floor((now + t.spare.leadMs) / 1000 / step) * step + step
  const halves = Array.from({ length: t.spare.count }, (_, i) => (first + i * step) * 1000)
  return [...new Set([...next, ...halves])].sort((a, b) => a - b)
}

/**
 * The alarm of a sleep with the Wi-Fi off as the app sets it (ms): by the
 * panel's clock, which gains in that sleep, `clock.alarmLeadMs` early. The app
 * sets the clock right as it goes to sleep when it is `clock.setOffMs` off by
 * then; else it keeps gaining from the last time it was set.
 */
function alarmOnPanel(clock: Facts['clock'], alarm: number, now: number, t: Timings): number {
  const gain = clock.gain ?? t.clock.gain
  let since = now
  if (clock.setAt !== null) {
    const setAt = Math.min(clock.setAt, now)
    if (Math.abs(gain * (now - setAt)) < t.clock.setOffMs) since = setAt
  }
  return Math.floor(alarm - t.clock.alarmLeadMs + gain * (alarm - since))
}
