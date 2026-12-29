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
  /**
   * The alarms set on the panel and still to ring (ms, the server's clock): the current plan's and older plans' the app did not
   * cancel (panel_state.set_ms, committed with the last answer). They are what makes the app hold up past a plan change.
   */
  setMs: readonly number[]
  /** Where Samsung's screen refresh is set (ms), from the last sleep plan; null when there is none (panel_state.refresh_ms). */
  refreshMs: number | null
  /** The wake of the sleep the panel woke from (ms), null when it did not sleep: the alarm that rang, so it is not an old one. */
  lastWakeAt: number | null
  /** Whether the app's question is a wake (it just came up): the alarm it woke for has rung. */
  woken: boolean
}

/** What the app does next (protocol/answer.ts writes it out). */
export type Decision =
  /** Restart the panel so the launcher installs `version`; the `tries`th reboot for it. */
  | { action: 'reboot'; version: string; tries: number }
  /** Stay up on the charger; `alarms` (ms): set should the panel go to sleep by itself. `parkMs` on a hold: where the panel's own screen refresh goes, 12 h out, so it never redraws after the change (Frame 98e80a); the app then cancels Tizen's alarms (`launchAlarms([])`, Frame c9d6101) — the stale one that would wake it again. `trackMs`: what to record as set (what rings); `alarms` when not given — a hold arms the panel-clock alarm, which rings at the plan's wake. */
  | { action: 'stay'; alarms: number[]; parkMs?: number; trackMs?: number[] }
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
  // What the plan asks the panel to set: its wake, moved onto Samsung's refresh
  // minute when the two are within a minute (Frame 98e80a), so the refresh is
  // not a second event and a usual day needs no stay and no second draw, and
  // then to the moment already standing on the panel when it is within a minute
  // (Frame _as_set): a plan reckoned anew a few seconds off (a clock gain, a
  // plan re-read) must not arm a second alarm for the one change (1.145.652).
  // The deep-sleep alarm is that wake moved onto the panel's clock, so it is
  // derived from the snapped wake rather than snapped against the wake itself:
  // this port stores the wake in set_ms (Frame stores the panel alarm there),
  // and the alarm is early by the clock's lead, not the same moment.
  const planned = snapToRefresh(wake, f.refreshMs, f.lastWakeAt, t)
  const wakeAt = asSet([planned], f.setMs, t.snap.sameMinuteMs)[0]!
  // One alarm: the app starts itself at it (its Tizen alarm), so every wake runs the app.
  const deep = f.scheduler.standby === 'deep'
  const sleep: Decision = {
    action: 'sleep',
    wakeAt,
    alarm: deep ? alarmOnPanel(f.clock, wakeAt, f.now, t) : wakeAt,
    standby: !deep,
  }
  // The panel may still carry alarms from an older plan (a plan change while
  // it slept or was up) and Samsung's refresh at a minute the plan does not
  // ride on. Hold up past them instead of sleeping through a stale alarm
  // (Frame 434062), parking the panel's own refresh 12 h out while it does
  // (98e80a). What has rung is dropped first: it is not an old alarm.
  const plan = [wakeAt, sleep.alarm]
  const early = earlyMs(f.scheduler.standby, t.sleep)
  // The hold reaches `hold.tailMs` past an alarm, so its lookback reaches too:
  // an alarm that rang 61-90 s ago still holds the panel up (both occurrences
  // of a minute the clock set back). The state still drops rung alarms at
  // `hold.pastMs` (withDecision/tracked); the hold itself ends at each alarm
  // + the tail.
  const heldArmed = forgetRung(f.setMs, plan, f.now, f.lastWakeAt, early, f.woken, t, t.hold.pastMs + t.hold.tailMs)
  // The refresh the state holds is the last sleep plan's. Once the panel is up
  // for that wake (it may have rung early), that sleep is over and the refresh
  // will be set again by the next sleep — it is not an event left to hold for
  // (Tizen moves it there on every sleep). Before that wake (or with no wake
  // recorded) it is live: a plan change can leave the panel refreshing at a
  // minute the new plan does not ride on, and the app stays up for it.
  const upForWake = f.woken && f.lastWakeAt !== null && f.now >= f.lastWakeAt - early
  const refresh = upForWake ? null : f.refreshMs
  const held = holdUntil(heldArmed, plan, refresh, f.now, t)
  if (held !== null) {
    // Stay for it, carrying the current plan's alarm so the panel has it set
    // while it is up, and park its own refresh 12 h out (Frame 98e80a). What
    // is recorded as set is the plan's wake: the panel-clock alarm the app
    // arms for a deep sleep rings at the wake (its clock gains), not at the
    // early value it was given. The park cancels Tizen's alarms (Frame
    // c9d6101): the stale one that would wake the panel again goes with it.
    return {
      action: 'stay',
      alarms: [sleep.alarm],
      trackMs: [sleep.wakeAt],
      parkMs: f.now + t.hold.parkMs,
    }
  }
  return sleep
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

/**
 * The state that goes with the decision. A hold stays up with the plan's
 * alarms set and parks the panel's refresh (parkMs); a sleep is the plan's
 * alarm, and the refresh the app moves to it. Either way the alarms still set
 * are kept (setMs), minus what has rung, so the next answer can hold again.
 */
export function withDecision(state: AppState, d: Decision, now: number, t: Timings, lastWakeAt: number | null = null, woken = false): AppState {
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
      // The ones still to ring from older plans stay in set_ms: the next answer
      // holds past them rather than sleep through them (Frame 434062).
      return {
        ...state,
        wakes: d.alarms.map((a) => toIso(a)),
        setMs: tracked(
          state.setMs ?? [],
          d.trackMs ?? d.alarms,
          now,
          lastWakeAt,
          state.scheduler ? earlyMs(state.scheduler.standby, t.sleep) : t.sleep.earlyMs,
          woken,
          t,
        ),
        refreshMs: state.refreshMs ?? null,
      }
    case 'wait':
      return state
    case 'sleep':
      // The sleep plan is what the panel sleeps on: its wake, and the refresh
      // the app moves to it (the same minute, snapped). set_ms holds when the
      // alarms ring (the wake), not the panel-clock value the app arms for a
      // deep sleep, which is early by the clock's gain and would look like an
      // old alarm still to come. The alarms still to ring from older plans are
      // kept (Frame _note_set unions, _forget_rung drops only the rung and what
      // is past), so the next answer can hold past them: a sleep must not erase
      // the wait-out of the extras.
      return {
        ...state,
        asleep: true,
        wakeAt: toIso(d.wakeAt),
        wakes: [toIso(d.wakeAt)],
        standby: d.standby,
        sleptAt: toIso(now),
        setMs: tracked(
          state.setMs ?? [],
          [d.wakeAt],
          now,
          lastWakeAt,
          state.scheduler ? earlyMs(state.scheduler.standby, t.sleep) : t.sleep.earlyMs,
          woken,
          t,
        ),
        refreshMs: d.alarm,
      }
    default:
      return d satisfies never
  }
}

/**
 * The alarms set on the panel after this answer: this plan's, plus the ones
 * still to ring from older plans — not past, and not the one the panel just
 * woke at (they rang) — sorted. Frame 434062 keeps the older plans' alarms in
 * its state and drops the ones that rang, so the next answer can hold past them.
 */
function tracked(
  setMs: readonly number[],
  emitted: readonly number[],
  now: number,
  lastWakeAt: number | null,
  earlyMs: number,
  woken: boolean,
  t: Timings,
): number[] {
  return [...new Set([...emitted, ...forgetRung(setMs, emitted, now, lastWakeAt, earlyMs, woken, t)])].sort((a, b) => a - b)
}

/**
 * The alarms that have rung and can be dropped: the wake the panel just came
 * up for (within the early window, alarms ring early and a deep sleep's clock
 * gains), and anything more than `hold.pastMs` in the past. What is still
 * ahead and not the plan's stays: it is set on the panel, and the app must not
 * sleep through it.
 */
function forgetRung(
  setMs: readonly number[],
  plan: readonly number[],
  now: number,
  lastWakeAt: number | null,
  earlyMs: number,
  woken: boolean,
  t: Timings,
  pastMs: number = t.hold.pastMs,
): number[] {
  const onPlan = new Set(plan)
  return setMs.filter((ms) => {
    if (onPlan.has(ms)) return true
    // The alarm of the wake the panel just came up for — it may have rung up
    // to `earlyMs` before the scheduled wake (alarms ring early, and a deep
    // sleep's clock gains), so it is dropped however its value sits against
    // now. Only a wake question means it came up for that wake; a poll from a
    // panel that was already up leaves an alarm still to ring in place.
    if (woken && lastWakeAt !== null && Math.abs(ms - lastWakeAt) <= earlyMs) return false
    // One that rang more than `pastMs` ago is gone; one still within that
    // minute is holding (it is ringing, or late), and the hold covers it. The
    // hold asks with `pastMs + tail`, so an alarm 61-90 s old still reaches
    // it; the state drops it at the plain `pastMs`.
    return ms > now - pastMs
  })
}

/**
 * When the app has to stay up for something the plan does not cover: an alarm
 * set on the panel from an older plan, or Samsung's own screen refresh at a
 * minute the plan does not ride on (Frame 434062, 98e80a, c9d6101). The hold
 * runs to `hold.tailMs` (90 s) past the latest of them, so a minute the clock
 * was set back has both occurrences behind it before the panel sleeps; null
 * when the panel can sleep. The app cancels Tizen's alarms on the park the
 * hold brings (Frame c9d6101): a stale one would wake the panel again, and the
 * app sets its own on the next sleep.
 */
function holdUntil(
  armed: readonly number[],
  plan: readonly number[],
  refreshMs: number | null,
  now: number,
  t: Timings,
): number | null {
  const onPlan = new Set(plan)
  const windowEnd = now + t.hold.mostMs
  const tail = t.hold.tailMs
  let until: number | null = null
  const consider = (at: number) => {
    if (at < now || at > windowEnd + tail) return
    until = until === null ? at : Math.max(until, at)
  }
  const old = armed.filter((ms) => !onPlan.has(ms))
  // Each old alarm holds the panel up to `tail` past it: an alarm that rang
  // 61-90 s ago still holds, though `hold.pastMs` alone would drop it. The
  // armed list reaches `pastMs + tail` back, so the hold sees it; the hold
  // itself ends at the alarm + the tail.
  for (const ms of old) {
    if (ms > windowEnd) continue
    consider(ms + tail)
  }
  // A duplicated minute: several old alarms within a minute or two of each
  // other, the same minute coming round again. Hold past the last of them + the
  // tail, so the last occurrence has passed (not only the window).
  const duplicated = duplicatedMinute(old.filter((ms) => ms <= windowEnd), tail)
  if (duplicated !== null) consider(duplicated + tail)
  // The refresh the plan will ride on: hold past its minute + the tail.
  const refresh = nextRefresh(refreshMs, now, t)
  if (refresh !== null && refresh <= windowEnd && !plan.some((a) => sameMinute(a, refresh))) {
    consider(refresh + tail)
  }
  return until
}

/**
 * The last of old alarms within `tailMs` of each other (a minute the clock set
 * back came round twice), or null. Sorted, so the last of the closest group is
 * the furthest occurrence.
 */
function duplicatedMinute(alarms: readonly number[], tail: number): number | null {
  const sorted = [...alarms].sort((a, b) => a - b)
  let best: number | null = null
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j] - sorted[i] > tail) break
      if (best === null || sorted[j] > best) best = sorted[j]
    }
  }
  return best
}

/** The next Samsung refresh: the minute `refreshMs` is at, next time it comes (at or after now minus the ring tolerance). Null when there is no refresh. */
function nextRefresh(refreshMs: number | null, now: number, t: Timings): number | null {
  if (refreshMs === null) return null
  const at = new Date(refreshMs)
  const minutes = at.getHours() * 60 + at.getMinutes()
  let next = minuteOfDay(now, minutes)
  if (next < now - t.hold.pastMs) next = plusDay(next)
  return next
}

/** `now` at a minute of day (hours and minutes, in the server's time zone, where the scheduler's cron is read). */
function minuteOfDay(now: number, minutes: number): number {
  const at = new Date(now)
  at.setHours(0, 0, 0, 0)
  at.setMinutes(minutes, 0, 0)
  return at.getTime()
}

/** One day later at the same time, across a DST change. */
function plusDay(at: number): number {
  const d = new Date(at)
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Whether two times are in the same minute (the seconds do not matter for Samsung's refresh). */
function sameMinute(a: number, b: number): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return x.getHours() === y.getHours() && x.getMinutes() === y.getMinutes()
}

/**
 * The planned alarm, moved onto Samsung's refresh minute when the two are
 * within `snap.sameMinuteMs` (Frame 98e80a): one event instead of an alarm plus
 * a refresh, so there is nothing to stay up for and no second draw. The refresh
 * is a daily minute, so the one nearest the alarm is used; null when there is
 * no refresh to match (it was never set) or the alarm is further off than a
 * minute, in which case it stays as it is.
 */
function snapToRefresh(alarm: number, refreshMs: number | null, lastWakeAt: number | null, t: Timings): number {
  if (refreshMs === null) return alarm
  // The refresh of the wake the panel just had is that wake's own alarm (the
  // app moves it to the last alarm on sleep, deep sleep early by the clock
  // gain): snapping to it would only move the wake by that lead, not join two
  // events. A refresh from an earlier plan is a separate event and is snapped to.
  if (lastWakeAt !== null && (Math.abs(refreshMs - lastWakeAt) <= t.hold.rungAheadMs || Math.abs(alarm - lastWakeAt) <= t.hold.rungAheadMs)) return alarm
  const refresh = new Date(refreshMs)
  const at = new Date(alarm)
  at.setSeconds(0, 0)
  at.setHours(refresh.getHours(), refresh.getMinutes(), 0, 0)
  const day = 86_400_000
  const candidates = [at.getTime(), at.getTime() - day, at.getTime() + day]
  const nearest = candidates.reduce((best, c) => (Math.abs(c - alarm) < Math.abs(best - alarm) ? c : best))
  return Math.abs(nearest - alarm) <= t.snap.sameMinuteMs ? nearest : alarm
}

/**
 * The plan at the moments already standing on the panel (Frame `_as_set`):
 * every planned alarm is moved to the nearest standing `set_ms` entry when
 * that is no more than `sameMinuteMs` (60 s, Frame SAME_MINUTE) away, and
 * keeps its computed value otherwise. Reckoned anew at every question a plan
 * can come out a few seconds off (a clock gain, a plan re-read); the app sets
 * each moment once, so without this it would arm a second alarm for one
 * change. The caller passes the wake moments this port stores in `set_ms`;
 * a deep-sleep alarm is the wake moved onto the panel's clock and is derived
 * from the snapped wake, not snapped again.
 */
export function asSet(plan: readonly number[], setMs: readonly number[], sameMinuteMs: number): number[] {
  if (setMs.length === 0) return [...plan]
  return plan.map((alarm) => {
    const nearest = setMs.reduce((best, ms) => (Math.abs(ms - alarm) < Math.abs(best - alarm) ? ms : best), setMs[0]!)
    return Math.abs(nearest - alarm) <= sameMinuteMs ? nearest : alarm
  })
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
