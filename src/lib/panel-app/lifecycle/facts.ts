import type { AppState } from '../../api-schemas.js'
import { toIso } from '../../time.js'
import type { AppRuntime } from './state-store.js'
import type { Timings } from '../timings.js'

/*
 * What the supervisor sees of a panel's app at a moment, worked out once
 * from its state and runtime (proposal 05a). Pure: no database, no clock,
 * no MDC. The supervisor's rules decide on these facts; why each one is
 * what it is comes from Frame's experiments (supervisor.ts).
 */

export interface SupervisorInput {
  state: AppState
  runtime: Readonly<AppRuntime>
  /** A changed scheduler waits for the panel (PanelStatus.schedulerPending). */
  schedulerPending: boolean
  /** Milliseconds until a panel told to sleep is down for sure (PanelStateStore.msUntilSurelyDown); 0 when it is not going down. */
  msUntilSurelyDown: number
  /** When the server started (ms): before anything was heard since, the app counts as heard then. */
  startedAt: number
  /** What the panel's clock gains asleep until its own rate is learnt (TIMINGS.clock.gain). */
  clockGain: number
  now: number
}

export interface Facts {
  now: number
  /** The app runs (asked at least once since it was installed). */
  active: boolean
  asleep: boolean
  /** Asleep in the network (false: the Wi-Fi is off). */
  standby: boolean
  /** Not heard from for `silentAfterMs`, nor installed since. */
  silent: boolean
  /** The alarm that last rang (ms), unless the app was heard from since it went down; asleep only. */
  rungAlarm: number | null
  /** No word `missedAfterMs` after that alarm: the wake was missed. */
  missed: boolean
  /** Missed, and not noted yet for this alarm (runtime.missedWake). */
  newlyMissed: boolean
  /** Never ran, missed its wake, or silent after `silentStarts` starts: installed afresh. */
  lost: boolean
  /** Still silent `downAfterReinstallMs` after a reinstall: put into deep sleep. */
  reinstallStale: boolean
  /** On battery, starts unanswered past `frozenStarts`: too soon for another one. */
  backingOff: boolean
  /** Up now by the button, as far as the server can tell. */
  buttonWake: boolean
  /** Up now for Samsung's daily screen refresh, not an alarm. */
  refreshWake: boolean
  /**
   * Up, or a wake that is no plan check is due or ringing (Samsung's refresh,
   * an alarm of an older plan): the app should be running. Not the button, not
   * settling, not going down — those have their own rules (Frame c9d6101:
   * every wake that is no plan check gets the app).
   */
  unplannedWake: boolean
  /** The sleep-time re-check (Frame's `_look_again`) is due: the launcher asked while the panel went down and the time has come. */
  lookAgainDue: boolean
  /** Starts without an answer have reached the reinstall point (frozenStarts): the frozen path owns an awake panel. */
  frozen: boolean
  /** The unplanned-wake attend is running (it has tried at least once) and should keep its schedule. */
  attendRunning: boolean
  /** Just told to sleep: still going down, or restarted by the launcher as it does. */
  settling: boolean
  /** An alarm about to ring or just rung. */
  nearAlarm: boolean
  /** Told to sleep and not down for sure yet. */
  goingDown: boolean
  /** Heard from within `heardEveryMs`. */
  heardRecently: boolean
  /** Not heard from for `heardEveryMs`, counting from the server's start when nothing was heard since. */
  quietSinceStart: boolean
  /** Starts left for a silent app before it counts as lost. */
  silentStartsLeft: boolean
  /** The rung alarm is `startAfterAlarmMs` past: the app is started if it did not ask. */
  alarmStartDue: boolean
  /** Asleep in the network and not woken over the network for this alarm yet (runtime.wokenFor). */
  wakeOnLanForAlarm: boolean
  /** The alarm the launcher's question is for: rung, or about to ring (`ringEarlyMs`). */
  launcherAlarm: number | null
  /** That alarm is the sleep's last and Tizen's own alarm starts the app (~30 s after its time). */
  selfStartCovers: boolean
  /** Whether each kind of attempt is due again. */
  due: { start: boolean; install: boolean; buttonLook: boolean; reinstall: boolean; attend: boolean }
}

export function observe({ state, runtime, schedulerPending, msUntilSurelyDown, startedAt, clockGain, now }: SupervisorInput, timings: Timings['supervisor']): Facts {
  const installed = state.installedAt ? Date.parse(state.installedAt) : null
  const seen = latest(state.seenAt ? Date.parse(state.seenAt) : null, runtime.heardAt, installed !== null && installed <= now ? installed : null)
  const silent = seen === null || now - seen >= timings.silentAfterMs
  // The alarm that last rang; heard from since it went down (or, not known, since the alarm), the app runs.
  let rungAlarm = state.asleep ? lastAlarmAtOrBefore(state, now) : null
  if (rungAlarm !== null && runtime.heardAt !== null && runtime.heardAt > (runtime.wentDownAt ?? rungAlarm - timings.ringEarlyMs)) rungAlarm = null
  const rungIso = rungAlarm !== null ? toIso(rungAlarm) : null
  const missed = rungAlarm !== null && now >= rungAlarm + timings.missedAfterMs

  const settling = state.sleptAt !== null && now - Date.parse(state.sleptAt) < timings.settleMs
  const nearAlarm = alarms(state).some((a) => a - timings.strayBeforeMs <= now && now <= a + timings.strayAfterMs)
  const refreshWake = isRefreshWake(state, runtime, now, nearAlarm, clockGain, timings)
  const buttonWake = state.asleep && !(state.standby && !schedulerPending) && !refreshWake && !(settling || nearAlarm)
  const goingDown = msUntilSurelyDown > 0

  /**
   * An alarm of an older plan, due or ringing (not one of the current sleep's,
   * which the panel may have set early by its clock's gain): a wake that is no
   * plan check. The window is the supervisor's stray one: it rang, or is about
   * to ring, and the panel may have woken by it without the app.
   */
  const currentWakes = alarms(state)
  const oldAlarmDue = state.setMs.some((a) => {
    if (currentWakes.some((c) => Math.abs(c - a) <= timings.strayBeforeMs)) return false
    return a >= now - timings.strayAfterMs && a <= now + timings.strayBeforeMs
  })
  const nonPlanWake = oldAlarmDue || refreshWake
  /**
   * The panel is up, or a wake that is no plan check is due or ringing (an
   * old alarm, Samsung's refresh): the app should be running. Such a wake is
   * attended even if the button is possible too — the alarm/refresh is a wake
   * the app did not ask for. A plan check (nearAlarm), settling and going down
   * have their own rules and are left alone (Frame c9d6101: every wake that is
   * no plan check gets the app).
   */
  const unplannedWake = !nearAlarm && !settling && !goingDown && (nonPlanWake || !state.asleep)
  /** The attend (Frame's `_attend`): the first try, or one `attendEveryMs` after the last, up to `attendTries`. */
  const attendDue =
    runtime.attendTries < timings.attendTries &&
    (runtime.attendTriedAt === null || now - runtime.attendTriedAt >= timings.attendEveryMs) &&
    (runtime.attendUntil === null || now <= runtime.attendUntil)
  /** Starts without an answer have reached the reinstall point: the frozen path, not an attend, owns an awake panel. */
  const frozen = runtime.unanswered >= timings.frozenStarts
  /** The attend is running: it has tried, and keeps its 45 s schedule even if the wake has moved out of the stray window. */
  const attendRunning = runtime.attendTries > 0
  const lookAgainDue = runtime.lookAgainAt !== null && now >= runtime.lookAgainAt

  const launcherAlarm = lastAlarmAtOrBefore(state, now + timings.ringEarlyMs)
  const all = alarms(state)

  return {
    now,
    active: state.active,
    asleep: state.asleep,
    standby: state.standby,
    silent,
    rungAlarm,
    missed,
    newlyMissed: state.active && missed && runtime.missedWake !== rungIso,
    lost: !state.active || missed || (!state.asleep && silent && runtime.silentStarts >= timings.silentStarts),
    reinstallStale: runtime.reinstallPending && runtime.reinstalledAt !== null && now - runtime.reinstalledAt >= timings.downAfterReinstallMs,
    backingOff: isBackingOff(state, runtime, now, timings),
    buttonWake,
    refreshWake,
    unplannedWake,
    lookAgainDue,
    frozen,
    attendRunning,
    settling,
    nearAlarm,
    goingDown,
    heardRecently: runtime.heardAt !== null && now - runtime.heardAt < timings.heardEveryMs,
    quietSinceStart: now - (runtime.heardAt ?? startedAt) >= timings.heardEveryMs,
    silentStartsLeft: runtime.silentStarts < timings.silentStarts,
    alarmStartDue: rungAlarm !== null && rungAlarm + timings.startAfterAlarmMs <= now,
    wakeOnLanForAlarm: state.standby && rungIso !== runtime.wokenFor,
    launcherAlarm,
    selfStartCovers: launcherAlarm !== null && runtime.selfStart && launcherAlarm === all[all.length - 1],
    due: {
      start: isDue(runtime.startTriedAt, timings.startEveryMs, now),
      install: isDue(runtime.installTriedAt, timings.installEveryMs, now),
      buttonLook: isDue(runtime.buttonLookedAt, timings.buttonLookEveryMs, now),
      reinstall: isDue(runtime.reinstalledAt, timings.reinstallEveryMs, now),
      attend: attendDue,
    },
  }
}

/** On battery, with starts unanswered past `frozenStarts`: too soon for another one, so the panel can go to sleep. */
function isBackingOff(state: AppState, runtime: Readonly<AppRuntime>, now: number, timings: Timings['supervisor']): boolean {
  const extra = runtime.unanswered - timings.frozenStarts
  if (extra <= 0 || state.charging === true) return false
  const gap = Math.min(timings.backoffMaxMs, timings.backoffFirstMs * 2 ** (extra - 1))
  const tried = latest(runtime.startTriedAt, runtime.installTriedAt, runtime.buttonLookedAt)
  return tried !== null && now - tried < gap
}

/**
 * Up now for Samsung's daily screen refresh, not an alarm: set right as the
 * panel went to sleep, its clock gains with the Wi-Fi off and passes the
 * refresh's hour and minute about a panel's day before the alarm it rides on.
 */
function isRefreshWake(state: AppState, runtime: Readonly<AppRuntime>, now: number, nearAlarm: boolean, clockGain: number, timings: Timings['supervisor']): boolean {
  if (!state.asleep || state.standby || runtime.refreshFor === null || nearAlarm) return false
  const day = 86_400_000 / (1 + (state.clockGain ?? clockGain))
  const slept = state.sleptAt ? Date.parse(state.sleptAt) : null
  for (let moment = runtime.refreshFor - day; slept !== null && moment > slept; moment -= day) {
    if (moment - timings.refreshBeforeMs <= now && now <= moment + timings.refreshAfterMs) return true
  }
  return false
}

/** Every alarm of the current sleep (ms). */
function alarms(state: AppState): number[] {
  const wakes = state.wakes.length ? state.wakes : state.wakeAt ? [state.wakeAt] : []
  return wakes.map((w) => Date.parse(w)).sort((a, b) => a - b)
}

/** The last alarm at or before `moment`. */
function lastAlarmAtOrBefore(state: AppState, moment: number): number | null {
  const past = alarms(state).filter((a) => a <= moment)
  return past.length ? past[past.length - 1]! : null
}

/** Never done, or done at least `every` before `now`: due again. */
export function isDue(last: number | null, every: number, now: number): boolean {
  return last === null || now - last >= every
}

function latest(...times: (number | null)[]): number | null {
  const known = times.filter((x): x is number => x !== null)
  return known.length ? Math.max(...known) : null
}
