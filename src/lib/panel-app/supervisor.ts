import { MdcConnectionError, MdcError } from '../mdc/index.js'
import type { Panel, PanelRegistry } from '../panels/registry.js'
import { toIso } from '../time.js'
import type { AppState } from '../api-schemas.js'
import type { PanelApp } from '../context.js'
import { PanelAppError } from './errors.js'
import type { AppRuntime } from './state-store.js'
import type { Timings } from './timings.js'

/*
 * Keeps each panel's app running, as Frame's PanelApp.tick and launcher_up
 * do (server/src/frame_server/panel_app.py), with its reasons:
 *
 * - After a sleep with the Wi-Fi off (and after the button, or a reboot for a
 *   new package) the panel boots cold, and its launcher seldom starts the app
 *   itself: selecting the Custom source over MDC (0xC7 81 01) does. So the
 *   app is started after an alarm it does not ask at, after the button, when
 *   the launcher fetches sssp_config.xml (the moment a cold-booted panel can
 *   take a start), and when it went silent while awake.
 * - Starts that are acknowledged but never answered: the app is installed
 *   afresh with a new version, and if even that stays silent the panel is put
 *   into deep sleep, to boot afresh at its next alarm or the button.
 * - Every MDC session keeps the panel up: on battery, starts without answer
 *   space out (doubling up to an hour).
 * - Never while the panel goes down (a start racing goToSleep() left the app
 *   dead for good), around an alarm, or at Samsung's daily screen refresh.
 *
 * A panel is supervised once its app was installed (it has a PIN, a package,
 * and was started over MDC at least once).
 */

/** What the supervisor works with of the panel's app. */
export type SupervisorParts = Pick<PanelApp, 'clock' | 'timings' | 'battery' | 'packages' | 'states' | 'device' | 'wol' | 'installer' | 'status'>

export interface SupervisorOptions {
  log?: (panelId: string, message: string) => void
}

export class Supervisor {
  private stopTimer: (() => void) | null = null
  private readonly busy = new Set<string>()
  private readonly log: (panelId: string, message: string) => void
  /** The supervisor's timings, from the panel app's (PanelApp.timings): one set for both. */
  private readonly timings: Timings['supervisor']
  /** What the panel's clock gains asleep until its own rate is learnt. */
  private readonly clockGain: number
  /** Before anything was heard since the server started, the app counts as heard then. */
  private readonly startedAt: number

  constructor(
    private readonly panels: PanelRegistry,
    private readonly app: SupervisorParts,
    options: SupervisorOptions = {},
  ) {
    this.log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`))
    this.timings = app.timings.supervisor
    this.startedAt = app.clock.now()
    this.clockGain = app.timings.clock.gain
  }

  start(): void {
    if (this.stopTimer) return
    this.stopTimer = this.app.clock.setInterval(() => void this.tick(), this.timings.tickMs)
  }

  stop(): void {
    this.stopTimer?.()
    this.stopTimer = null
  }

  /** Looks at every supervised panel once; one look per panel at a time. */
  async tick(now = this.app.clock.now()): Promise<void> {
    await Promise.all(this.panels.list().map((panel) => this.guarded(panel, () => this.check(panel, now))))
  }

  /**
   * The panel's launcher fetched sssp_config.xml: a cold boot, and it waits.
   * The app is started at once when the server would start it a little later
   * anyway. In the background.
   */
  launcherAsked(panel: Panel, now = this.app.clock.now()): Promise<void> {
    return this.guarded(panel, () => this.launcherUp(panel, now))
  }

  private async guarded(panel: Panel, work: () => Promise<void>): Promise<void> {
    if (!this.supervised(panel) || this.busy.has(panel.id)) return
    this.busy.add(panel.id)
    try {
      await work()
    } catch (err) {
      this.log(panel.id, `supervising the app failed: ${(err as Error).message}`)
    } finally {
      this.busy.delete(panel.id)
    }
  }

  private supervised(panel: Panel): boolean {
    return !!panel.pin && this.app.states.get(panel.id).installedAt !== null && this.app.packages.info(panel.id) !== null
  }

  /** Frame's tick. */
  private async check(panel: Panel, t: number): Promise<void> {
    const state = this.app.states.get(panel.id)
    const r = this.app.states.runtime(panel.id)
    const installed = state.installedAt ? Date.parse(state.installedAt) : null
    const seen = latest(state.seenAt ? Date.parse(state.seenAt) : null, r.heardAt, installed !== null && installed <= t ? installed : null)
    const silent = seen === null || t - seen >= this.timings.silentAfterMs
    // The alarm that last rang; heard from since it went down (or, not known, since the alarm), the app runs.
    let wake = state.asleep ? rung(state, t) : null
    if (wake !== null && r.heardAt !== null && r.heardAt > (r.wentDownAt ?? wake - this.timings.ringEarlyMs)) wake = null
    const missed = wake !== null && t >= wake + this.timings.missedAfterMs
    const wakeIso = wake !== null ? toIso(wake) : null
    if (state.active && missed && r.missedWake !== wakeIso) {
      r.missedWake = wakeIso
      this.log(panel.id, `the app did not wake at ${wakeIso}`)
    }
    const lost = !state.active || missed || (!state.asleep && silent && r.silentKicks >= this.timings.silentKicks)
    if (r.reinstallPending && r.reinstalledAt !== null && t - r.reinstalledAt >= this.timings.downAfterReinstallMs) {
      await this.putDown(panel, t)
      return
    }
    if (this.backingOff(state, r, t)) return
    if (lost) {
      if (due(r.nudgedAt, this.timings.nudgeEveryMs, t)) {
        r.nudgedAt = t
        await this.nudge(panel)
      }
      return
    }
    if (!state.asleep) {
      if (silent && due(r.kickedAt, this.timings.kickEveryMs, t) && r.silentKicks < this.timings.silentKicks) {
        r.kickedAt = t
        r.silentKicks++
        this.log(panel.id, `the app has been silent since ${state.seenAt}`)
        if (!(await this.kick(panel))) this.fellAsleep(panel, t)
      }
      return
    }
    if (this.buttonWake(panel, state, r, t) && due(r.lookedAt, this.timings.buttonLookEveryMs, t)) {
      r.lookedAt = t
      await this.kick(panel, { quiet: true, why: 'woke by the button' })
      return
    }
    if (wake !== null && wake + this.timings.kickAfterMs <= t && due(r.kickedAt, this.timings.kickEveryMs, t)) {
      r.kickedAt = t
      const answered = await this.kick(panel, { quiet: true, why: `did not ask after its alarm at ${wakeIso}` })
      if (!answered && state.standby && wakeIso !== r.wokenFor) {
        // Asleep in the network, the panel did not wake at its alarm: the alarm was gone
        // (Frame 2026-11-02). Wake-on-LAN, once for each alarm.
        r.wokenFor = wakeIso
        this.log(panel.id, `the panel did not wake at its alarm at ${wakeIso}: waking it over the network`)
        await this.app.wol.wakeForChange(panel, `its alarm at ${wakeIso}`, { extra: false })
      }
    }
  }

  /** Frame's launcher_up. */
  private async launcherUp(panel: Panel, t: number): Promise<void> {
    const state = this.app.states.get(panel.id)
    const r = this.app.states.runtime(panel.id)
    if (!state.active || (r.heardAt !== null && t - r.heardAt < this.timings.heardEveryMs)) return
    if (this.app.states.downIn(panel.id, t) > 0 || this.backingOff(state, r, t)) return
    if (!due(r.kickedAt, this.timings.kickEveryMs, t)) return
    if (!state.asleep) {
      await this.panelUp(panel, state, r, t)
      return
    }
    const wake = rung(state, t + this.timings.ringEarlyMs)
    const all = alarms(state)
    if (wake !== null && r.selfStart && wake === all[all.length - 1]) return // Tizen's alarm starts it ~30 s after the alarm's time
    if (wake !== null) {
      r.kickedAt = t
      await this.kick(panel, { why: 'was not started by the launcher after its alarm' })
    } else if (this.refreshWake(state, r, t)) {
      this.log(panel.id, "Samsung's screen refresh woke the panel: left alone")
    } else if (this.buttonWake(panel, state, r, t)) {
      r.kickedAt = r.lookedAt = t
      await this.kick(panel, { quiet: true, why: 'woke by the button' })
    }
  }

  /** The panel answered (its launcher asked): an app silent for long is not running, and started. */
  private async panelUp(panel: Panel, state: AppState, r: AppRuntime, t: number): Promise<void> {
    const heard = r.heardAt ?? this.startedAt
    if (!state.active || t - heard < this.timings.heardEveryMs) return
    if (this.settling(state, t) || this.nearAlarm(state, t) || this.refreshWake(state, r, t)) return
    r.kickedAt = t
    await this.kick(panel, { why: 'did not run although the panel is up' })
  }

  /**
   * Starts the app (or restarts a hung one) over MDC: the launcher pointed at
   * it again and the Custom source selected. Not when the app asked meanwhile
   * or goes to sleep. After `timings.supervisor.frozenStarts` starts without a question, installs
   * it afresh instead. `quiet`: a panel that does not answer is no news.
   * Whether the panel answered.
   */
  private async kick(panel: Panel, { quiet = false, why = 'was silent' } = {}): Promise<boolean> {
    const r = this.app.states.runtime(panel.id)
    const frozen = r.unanswered >= this.timings.frozenStarts && due(r.reinstalledAt, this.timings.reinstallEveryMs, this.app.clock.now())
    if (frozen && (await this.reinstall(panel))) return true
    const contacts = r.contacts
    let skipped = false
    let source = 'unknown'
    try {
      await this.app.device.session(
        panel,
        async (mdc) => {
          if (r.contacts !== contacts || this.app.states.downIn(panel.id, this.app.clock.now()) > 0) {
            skipped = true
            return
          }
          try {
            source = (await mdc.contentSource()).toString(16).padStart(2, '0')
          } catch (err) {
            if (err instanceof MdcConnectionError) throw err
          }
          await this.app.device.startApp(mdc, panel.id)
        },
        { waking: false },
      )
    } catch (err) {
      if (!(err instanceof MdcError)) throw err
      const down = err instanceof MdcConnectionError
      if (!quiet || !down) this.log(panel.id, `could not start the app: ${err.message}`)
      return !down
    }
    if (skipped) {
      this.log(panel.id, 'the app asked or goes to sleep: not started')
      return true
    }
    r.unanswered++
    // Started, the launcher asks for the package: no second start for that (as after an install).
    r.kickedAt = this.app.clock.now()
    this.log(panel.id, `the app ${why}: started it over MDC (source was ${source}, ${r.unanswered} without an answer)`)
    return true
  }

  /** A new version of the package and the launcher pointed at it: installed afresh and started. Whether the panel took it. */
  private async reinstall(panel: Panel): Promise<boolean> {
    const r = this.app.states.runtime(panel.id)
    try {
      return await this.app.device.session(
        panel,
        async (mdc) => {
          const info = this.app.packages.rebuild(panel)
          if (!info) return false
          this.log(panel.id, `the app did not start after ${r.unanswered} starts over MDC: installing it again as ${info.version}`)
          r.reinstalledAt = this.app.clock.now()
          r.reinstallPending = true
          r.unanswered = 0
          await this.app.device.startApp(mdc, panel.id)
          return true
        },
        { waking: false },
      )
    } catch (err) {
      if (!(err instanceof MdcError)) throw err
      if (!(err instanceof MdcConnectionError)) this.log(panel.id, `could not install the app again: ${err.message}`)
      return false
    }
  }

  /** The panel does not run the app (never did, missed its wake, silent after the starts): installed and started, if it answers. */
  private async nudge(panel: Panel): Promise<void> {
    try {
      await this.app.installer.install(panel, { waking: false })
    } catch (err) {
      if (err instanceof MdcConnectionError) return // asleep: left alone
      if (!(err instanceof MdcError || err instanceof PanelAppError)) throw err
      this.log(panel.id, `could not start the app: ${err.message}`)
    }
  }

  /**
   * Still silent `timings.supervisor.downAfterReinstallMs` after a reinstall: the panel's web
   * runtime is stuck (MDC has no restart). Deep sleep over MDC (network
   * standby off, power off): it boots afresh at its next alarm or the button.
   */
  private async putDown(panel: Panel, t: number): Promise<void> {
    this.app.states.runtime(panel.id).reinstallPending = false
    try {
      await this.app.device.session(
        panel,
        async (mdc) => {
          await mdc.setNetworkStandby(false)
          await mdc.setPower(false)
        },
        { waking: false },
      )
    } catch (err) {
      if (!(err instanceof MdcError)) throw err
      this.log(panel.id, `could not put the panel to sleep: ${err.message}`)
      return
    }
    const state = this.app.states.update(panel.id, (s) => {
      s.asleep = true
      s.standby = false
      s.wakes = s.wakes.filter((a) => Date.parse(a) > t)
      s.wakeAt = s.wakes[0] ?? null
      s.sleptAt = toIso(t)
    })
    this.app.battery.track(panel.id, t, 'deep', state.charging === false)
    this.log(panel.id, `the app stays stuck after a reinstall: the panel sleeps deeply now and boots afresh at its next alarm (${state.wakeAt}) or the button`)
  }

  /**
   * Not told to sleep, silent, and the panel does not answer MDC: it went to
   * sleep by itself (unplugged it sleeps at once; after an alarm or Samsung's
   * screen refresh its auto sleep takes it down, on the charger too), with
   * the Wi-Fi off. Only its alarms (the spare ones on the charger) or the
   * button wake it, and the server looks for it over MDC to start the app.
   */
  private fellAsleep(panel: Panel, t: number): void {
    const state = this.app.states.update(panel.id, (s) => {
      s.asleep = true
      s.standby = false
      s.wakes = s.wakes.filter((a) => Date.parse(a) > t)
      s.wakeAt = s.wakes[0] ?? null
      s.sleptAt = null // down already: the panel did not answer
    })
    // Since it was last heard from, at the latest: when exactly it went down is not known.
    const heard = this.app.states.runtime(panel.id).heardAt
    this.app.battery.track(panel.id, heard !== null && heard <= t ? heard : t, 'deep', state.charging === false)
    this.log(panel.id, `the app fell silent and the panel does not answer: asleep by itself with the Wi-Fi off, until ${state.wakeAt ?? 'the button'}`)
  }

  /** On battery, with starts unanswered past `timings.supervisor.frozenStarts`: too soon for another one, so the panel can go to sleep. */
  private backingOff(state: AppState, r: AppRuntime, t: number): boolean {
    const extra = r.unanswered - this.timings.frozenStarts
    if (extra <= 0 || state.charging === true) return false
    const gap = Math.min(this.timings.backoffMaxMs, this.timings.backoffFirstMs * 2 ** (extra - 1))
    const tried = latest(r.kickedAt, r.nudgedAt, r.lookedAt)
    return tried !== null && t - tried < gap
  }

  /**
   * Up now by the button, as far as the server can tell: asleep with the
   * Wi-Fi off (or in the network with a change waiting), settled, and no
   * alarm about to ring or ringing, nor Samsung's refresh.
   */
  private buttonWake(panel: Panel, state: AppState, r: AppRuntime, t: number): boolean {
    if (!state.asleep || (state.standby && !this.app.status.pending(panel.id))) return false
    if (this.refreshWake(state, r, t)) return false
    return !(this.settling(state, t) || this.nearAlarm(state, t))
  }

  /** Just told to sleep: still going down, or restarted by the launcher as it does. */
  private settling(state: AppState, t: number): boolean {
    return state.sleptAt !== null && t - Date.parse(state.sleptAt) < this.timings.settleMs
  }

  /** An alarm about to ring or just rung. */
  private nearAlarm(state: AppState, t: number): boolean {
    return alarms(state).some((a) => a - this.timings.strayBeforeMs <= t && t <= a + this.timings.strayAfterMs)
  }

  /**
   * Up now for Samsung's daily screen refresh, not an alarm: set right as the
   * panel went to sleep, its clock gains with the Wi-Fi off and passes the
   * refresh's hour and minute about a panel's day before the alarm it rides on.
   */
  private refreshWake(state: AppState, r: AppRuntime, t: number): boolean {
    if (!state.asleep || state.standby || r.refreshFor === null || this.nearAlarm(state, t)) return false
    const day = 86_400_000 / (1 + (state.clockGain ?? this.clockGain))
    const slept = state.sleptAt ? Date.parse(state.sleptAt) : null
    for (let moment = r.refreshFor - day; slept !== null && moment > slept; moment -= day) {
      if (moment - this.timings.refreshBeforeMs <= t && t <= moment + this.timings.refreshAfterMs) return true
    }
    return false
  }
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
