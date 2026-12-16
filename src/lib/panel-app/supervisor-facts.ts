import type { AppState } from '../api-schemas.js'
import { toIso } from '../time.js'
import type { AppRuntime } from './state-store.js'
import type { Timings } from './timings.js'

/*
 * What the supervisor sees of a panel's app at a moment, worked out once
 * from its state and runtime (proposal 05a). Pure: no database, no clock,
 * no MDC. The supervisor's rules decide on these facts; why each one is
 * what it is comes from Frame's experiments (supervisor.ts).
 */

export interface SupervisorInput {
  state: AppState
  runtime: Readonly<AppRuntime>
  /** A change waits for the panel (PanelStatus.pending). */
  pending: boolean
  /** Milliseconds until a panel told to sleep is down for sure (PanelStateStore.downIn); 0 when it is not going down. */
  downIn: number
  /** When the server started (ms): before anything was heard since, the app counts as heard then. */
  startedAt: number
  /** What the panel's clock gains asleep until its own rate is learnt (TIMINGS.clock.gain). */
  clockGain: number
  t: number
}

export interface Facts {
  t: number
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
  /** Never ran, missed its wake, or silent after `silentKicks` starts: installed afresh. */
  lost: boolean
  /** Still silent `downAfterReinstallMs` after a reinstall: put into deep sleep. */
  reinstallStale: boolean
  /** On battery, starts unanswered past `frozenStarts`: too soon for another one. */
  backingOff: boolean
  /** Up now by the button, as far as the server can tell. */
  buttonWake: boolean
  /** Up now for Samsung's daily screen refresh, not an alarm. */
  refreshWake: boolean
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
  silentKickLeft: boolean
  /** The rung alarm is `kickAfterMs` past: the app is started if it did not ask. */
  alarmKickDue: boolean
  /** Asleep in the network and not woken over the network for this alarm yet (runtime.wokenFor). */
  wakeOnLanForAlarm: boolean
  /** The alarm the launcher's question is for: rung, or about to ring (`ringEarlyMs`). */
  launcherAlarm: number | null
  /** That alarm is the sleep's last and Tizen's own alarm starts the app (~30 s after its time). */
  selfStartCovers: boolean
  /** Whether each kind of attempt is due again. */
  due: { kick: boolean; nudge: boolean; look: boolean; reinstall: boolean }
}

export function observe({ state, runtime: r, pending, downIn, startedAt, clockGain, t }: SupervisorInput, timings: Timings['supervisor']): Facts {
  const installed = state.installedAt ? Date.parse(state.installedAt) : null
  const seen = latest(state.seenAt ? Date.parse(state.seenAt) : null, r.heardAt, installed !== null && installed <= t ? installed : null)
  const silent = seen === null || t - seen >= timings.silentAfterMs
  // The alarm that last rang; heard from since it went down (or, not known, since the alarm), the app runs.
  let rungAlarm = state.asleep ? rung(state, t) : null
  if (rungAlarm !== null && r.heardAt !== null && r.heardAt > (r.wentDownAt ?? rungAlarm - timings.ringEarlyMs)) rungAlarm = null
  const rungIso = rungAlarm !== null ? toIso(rungAlarm) : null
  const missed = rungAlarm !== null && t >= rungAlarm + timings.missedAfterMs

  const settling = state.sleptAt !== null && t - Date.parse(state.sleptAt) < timings.settleMs
  const nearAlarm = alarms(state).some((a) => a - timings.strayBeforeMs <= t && t <= a + timings.strayAfterMs)
  const refreshWake = isRefreshWake(state, r, t, nearAlarm, clockGain, timings)
  const buttonWake = state.asleep && !(state.standby && !pending) && !refreshWake && !(settling || nearAlarm)

  const launcherAlarm = rung(state, t + timings.ringEarlyMs)
  const all = alarms(state)

  return {
    t,
    active: state.active,
    asleep: state.asleep,
    standby: state.standby,
    silent,
    rungAlarm,
    missed,
    newlyMissed: state.active && missed && r.missedWake !== rungIso,
    lost: !state.active || missed || (!state.asleep && silent && r.silentKicks >= timings.silentKicks),
    reinstallStale: r.reinstallPending && r.reinstalledAt !== null && t - r.reinstalledAt >= timings.downAfterReinstallMs,
    backingOff: isBackingOff(state, r, t, timings),
    buttonWake,
    refreshWake,
    settling,
    nearAlarm,
    goingDown: downIn > 0,
    heardRecently: r.heardAt !== null && t - r.heardAt < timings.heardEveryMs,
    quietSinceStart: t - (r.heardAt ?? startedAt) >= timings.heardEveryMs,
    silentKickLeft: r.silentKicks < timings.silentKicks,
    alarmKickDue: rungAlarm !== null && rungAlarm + timings.kickAfterMs <= t,
    wakeOnLanForAlarm: state.standby && rungIso !== r.wokenFor,
    launcherAlarm,
    selfStartCovers: launcherAlarm !== null && r.selfStart && launcherAlarm === all[all.length - 1],
    due: {
      kick: due(r.kickedAt, timings.kickEveryMs, t),
      nudge: due(r.nudgedAt, timings.nudgeEveryMs, t),
      look: due(r.lookedAt, timings.buttonLookEveryMs, t),
      reinstall: due(r.reinstalledAt, timings.reinstallEveryMs, t),
    },
  }
}

/** On battery, with starts unanswered past `frozenStarts`: too soon for another one, so the panel can go to sleep. */
function isBackingOff(state: AppState, r: Readonly<AppRuntime>, t: number, timings: Timings['supervisor']): boolean {
  const extra = r.unanswered - timings.frozenStarts
  if (extra <= 0 || state.charging === true) return false
  const gap = Math.min(timings.backoffMaxMs, timings.backoffFirstMs * 2 ** (extra - 1))
  const tried = latest(r.kickedAt, r.nudgedAt, r.lookedAt)
  return tried !== null && t - tried < gap
}

/**
 * Up now for Samsung's daily screen refresh, not an alarm: set right as the
 * panel went to sleep, its clock gains with the Wi-Fi off and passes the
 * refresh's hour and minute about a panel's day before the alarm it rides on.
 */
function isRefreshWake(state: AppState, r: Readonly<AppRuntime>, t: number, nearAlarm: boolean, clockGain: number, timings: Timings['supervisor']): boolean {
  if (!state.asleep || state.standby || r.refreshFor === null || nearAlarm) return false
  const day = 86_400_000 / (1 + (state.clockGain ?? clockGain))
  const slept = state.sleptAt ? Date.parse(state.sleptAt) : null
  for (let moment = r.refreshFor - day; slept !== null && moment > slept; moment -= day) {
    if (moment - timings.refreshBeforeMs <= t && t <= moment + timings.refreshAfterMs) return true
  }
  return false
}

/** Every alarm of the current sleep (ms). */
function alarms(state: AppState): number[] {
  const wakes = state.wakes.length ? state.wakes : state.wakeAt ? [state.wakeAt] : []
  return wakes.map((w) => Date.parse(w)).sort((a, b) => a - b)
}

/** The last alarm at or before `t`. */
function rung(state: AppState, t: number): number | null {
  const past = alarms(state).filter((a) => a <= t)
  return past.length ? past[past.length - 1]! : null
}

function due(last: number | null, every: number, t: number): boolean {
  return last === null || t - last >= every
}

function latest(...times: (number | null)[]): number | null {
  const known = times.filter((x): x is number => x !== null)
  return known.length ? Math.max(...known) : null
}
