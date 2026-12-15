import { CONTENT_SOURCE_CUSTOM, MdcConnectionError, MdcError } from '../mdc/index.js'
import type { Panel, PanelRegistry } from '../panels/registry.js'
import { type AppRuntime, type AppState, CLOCK_GAIN, PanelAppError, type PanelApps } from './service.js'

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

/** How often each panel is looked at. */
export const TICK_MS = 5_000
/** Awake and not heard from this long: the app hung or quit. */
export const SILENT_AFTER_MS = 3 * 60_000
/** That many starts for a silent app, then it counts as lost. */
export const SILENT_KICKS = 3
/** No word from the app this long after its alarm: the wake was missed. */
export const MISSED_AFTER_MS = 15 * 60_000
/** Asleep: started this long after its alarm when it did not ask, then every KICK_EVERY_MS. */
export const KICK_AFTER_MS = 60_000
export const KICK_EVERY_MS = 2 * 60_000
/** Lost (never ran, missed its wake, silent after the starts): installed and started this often. */
export const NUDGE_EVERY_MS = 5 * 60_000
/** Asleep with the Wi-Fi off (or with a change waiting): looked for over MDC this often, the button may have woken it. */
export const BUTTON_LOOK_EVERY_MS = 60_000
/** Awake, the app is heard from at least this often. */
export const HEARD_EVERY_MS = 90_000
/** The launcher asks this long before an alarm's time at most (alarms ring early). */
export const RING_EARLY_MS = 2 * 60_000
/** Just told to sleep: still going down, or restarted by the launcher as it does. */
export const SETTLE_MS = 5 * 60_000
/** Around an alarm: up for it, not for the button. */
export const STRAY_BEFORE_MS = 2 * 60_000
export const STRAY_AFTER_MS = 12 * 60_000
/** Around Samsung's daily screen refresh: up for it, left alone. */
export const REFRESH_BEFORE_MS = 2 * 60_000
export const REFRESH_AFTER_MS = 7 * 60_000
/** That many starts acknowledged without a question: installed afresh, at most this often. */
export const FROZEN_STARTS = 2
export const REINSTALL_EVERY_MS = 30 * 60_000
/** Still silent this long after the reinstall: put into deep sleep. */
export const DOWN_AFTER_REINSTALL_MS = 10 * 60_000
/** On battery, starts without answer past FROZEN_STARTS space out up to this. */
export const BACKOFF_MAX_MS = 3_600_000

export interface SupervisorOptions {
  log?: (panelId: string, message: string) => void
  everyMs?: number
}

export class Supervisor {
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly busy = new Set<string>()
  private readonly log: (panelId: string, message: string) => void
  /** Before anything was heard since the server started, the app counts as heard then. */
  private readonly startedAt = Date.now()

  constructor(
    private readonly panels: PanelRegistry,
    private readonly apps: PanelApps,
    private readonly options: SupervisorOptions = {},
  ) {
    this.log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`))
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), this.options.everyMs ?? TICK_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Looks at every supervised panel once; one look per panel at a time. */
  async tick(now = new Date()): Promise<void> {
    await Promise.all(this.panels.list().map((panel) => this.guarded(panel, () => this.check(panel, now.getTime()))))
  }

  /**
   * The panel's launcher fetched sssp_config.xml: a cold boot, and it waits.
   * The app is started at once when the server would start it a little later
   * anyway. In the background.
   */
  launcherAsked(panel: Panel, now = new Date()): Promise<void> {
    return this.guarded(panel, () => this.launcherUp(panel, now.getTime()))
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
    return !!panel.pin && this.apps.state(panel.id).installedAt !== null && this.apps.packageInfo(panel.id) !== null
  }

  /** Frame's tick. */
  private async check(panel: Panel, t: number): Promise<void> {
    const state = this.apps.state(panel.id)
    const r = this.apps.runtime(panel.id)
    const installed = state.installedAt ? Date.parse(state.installedAt) : null
    const seen = latest(state.seenAt ? Date.parse(state.seenAt) : null, r.heardAt, installed !== null && installed <= t ? installed : null)
    const silent = seen === null || t - seen >= SILENT_AFTER_MS
    // The alarm that last rang; heard from since it went down (or, not known, since the alarm), the app runs.
    let wake = state.asleep ? rung(state, t) : null
    if (wake !== null && r.heardAt !== null && r.heardAt > (r.wentDownAt ?? wake - RING_EARLY_MS)) wake = null
    const missed = wake !== null && t >= wake + MISSED_AFTER_MS
    const wakeIso = wake !== null ? iso(wake) : null
    if (state.active && missed && r.missedWake !== wakeIso) {
      r.missedWake = wakeIso
      this.log(panel.id, `the app did not wake at ${wakeIso}`)
    }
    const lost = !state.active || missed || (!state.asleep && silent && r.silentKicks >= SILENT_KICKS)
    if (r.reinstallPending && r.reinstalledAt !== null && t - r.reinstalledAt >= DOWN_AFTER_REINSTALL_MS) {
      await this.putDown(panel, t)
      return
    }
    if (this.backingOff(state, r, t)) return
    if (lost) {
      if (due(r.nudgedAt, NUDGE_EVERY_MS, t)) {
        r.nudgedAt = t
        await this.nudge(panel)
      }
      return
    }
    if (!state.asleep) {
      if (silent && due(r.kickedAt, KICK_EVERY_MS, t) && r.silentKicks < SILENT_KICKS) {
        r.kickedAt = t
        r.silentKicks++
        this.log(panel.id, `the app has been silent since ${state.seenAt}`)
        if (!(await this.kick(panel))) this.fellAsleep(panel, t)
      }
      return
    }
    if (this.buttonWake(panel, state, r, t) && due(r.lookedAt, BUTTON_LOOK_EVERY_MS, t)) {
      r.lookedAt = t
      await this.kick(panel, { quiet: true, why: 'woke by the button' })
      return
    }
    if (wake !== null && wake + KICK_AFTER_MS <= t && due(r.kickedAt, KICK_EVERY_MS, t)) {
      r.kickedAt = t
      const answered = await this.kick(panel, { quiet: true, why: `did not ask after its alarm at ${wakeIso}` })
      if (!answered && state.standby && wakeIso !== r.wokenFor) {
        // Asleep in the network, the panel did not wake at its alarm: the alarm was gone
        // (Frame 2026-11-02). Wake-on-LAN, once for each alarm.
        r.wokenFor = wakeIso
        this.log(panel.id, `the panel did not wake at its alarm at ${wakeIso}: waking it over the network`)
        await this.apps.wakeForChange(panel, `its alarm at ${wakeIso}`, { extra: false })
      }
    }
  }

  /** Frame's launcher_up. */
  private async launcherUp(panel: Panel, t: number): Promise<void> {
    const state = this.apps.state(panel.id)
    const r = this.apps.runtime(panel.id)
    if (!state.active || (r.heardAt !== null && t - r.heardAt < HEARD_EVERY_MS)) return
    if (this.apps.downIn(panel.id, t) > 0 || this.backingOff(state, r, t)) return
    if (!due(r.kickedAt, KICK_EVERY_MS, t)) return
    if (!state.asleep) {
      await this.panelUp(panel, state, r, t)
      return
    }
    const wake = rung(state, t + RING_EARLY_MS)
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
    if (!state.active || t - heard < HEARD_EVERY_MS) return
    if (settling(state, t) || nearAlarm(state, t) || this.refreshWake(state, r, t)) return
    r.kickedAt = t
    await this.kick(panel, { why: 'did not run although the panel is up' })
  }

  /**
   * Starts the app (or restarts a hung one) over MDC: the launcher pointed at
   * it again and the Custom source selected. Not when the app asked meanwhile
   * or goes to sleep. After FROZEN_STARTS starts without a question, installs
   * it afresh instead. `quiet`: a panel that does not answer is no news.
   * Whether the panel answered.
   */
  private async kick(panel: Panel, { quiet = false, why = 'was silent' } = {}): Promise<boolean> {
    const r = this.apps.runtime(panel.id)
    const frozen = r.unanswered >= FROZEN_STARTS && due(r.reinstalledAt, REINSTALL_EVERY_MS, Date.now())
    if (frozen && (await this.reinstall(panel))) return true
    const contacts = r.contacts
    let skipped = false
    let source = 'unknown'
    try {
      await this.apps.session(
        panel,
        async (mdc) => {
          if (r.contacts !== contacts || this.apps.downIn(panel.id) > 0) {
            skipped = true
            return
          }
          try {
            source = (await mdc.contentSource()).toString(16).padStart(2, '0')
          } catch (err) {
            if (err instanceof MdcConnectionError) throw err
          }
          await mdc.setCustomAppUrl(this.apps.appUrl(panel.id))
          await mdc.setContentSource(CONTENT_SOURCE_CUSTOM)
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
    r.kickedAt = Date.now()
    this.log(panel.id, `the app ${why}: started it over MDC (source was ${source}, ${r.unanswered} without an answer)`)
    return true
  }

  /** A new version of the package and the launcher pointed at it: installed afresh and started. Whether the panel took it. */
  private async reinstall(panel: Panel): Promise<boolean> {
    const r = this.apps.runtime(panel.id)
    try {
      return await this.apps.session(
        panel,
        async (mdc) => {
          const info = this.apps.rebuildPackage(panel)
          if (!info) return false
          this.log(panel.id, `the app did not start after ${r.unanswered} starts over MDC: installing it again as ${info.version}`)
          r.reinstalledAt = Date.now()
          r.reinstallPending = true
          r.unanswered = 0
          await mdc.setCustomAppUrl(this.apps.appUrl(panel.id))
          await mdc.setContentSource(CONTENT_SOURCE_CUSTOM)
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
      await this.apps.install(panel, { waking: false })
    } catch (err) {
      if (err instanceof MdcConnectionError) return // asleep: left alone
      if (!(err instanceof MdcError || err instanceof PanelAppError)) throw err
      this.log(panel.id, `could not start the app: ${err.message}`)
    }
  }

  /**
   * Still silent DOWN_AFTER_REINSTALL_MS after a reinstall: the panel's web
   * runtime is stuck (MDC has no restart). Deep sleep over MDC (network
   * standby off, power off): it boots afresh at its next alarm or the button.
   */
  private async putDown(panel: Panel, t: number): Promise<void> {
    this.apps.runtime(panel.id).reinstallPending = false
    try {
      await this.apps.session(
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
    const state = this.apps.updateState(panel.id, (s) => {
      s.asleep = true
      s.standby = false
      s.wakes = s.wakes.filter((a) => Date.parse(a) > t)
      s.wakeAt = s.wakes[0] ?? null
      s.sleptAt = iso(t)
    })
    this.apps.battery.track(panel.id, new Date(t), 'deep', state.charging === false)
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
    const state = this.apps.updateState(panel.id, (s) => {
      s.asleep = true
      s.standby = false
      s.wakes = s.wakes.filter((a) => Date.parse(a) > t)
      s.wakeAt = s.wakes[0] ?? null
      s.sleptAt = null // down already: the panel did not answer
    })
    // Since it was last heard from, at the latest: when exactly it went down is not known.
    const heard = this.apps.runtime(panel.id).heardAt
    this.apps.battery.track(panel.id, new Date(heard !== null && heard <= t ? heard : t), 'deep', state.charging === false)
    this.log(panel.id, `the app fell silent and the panel does not answer: asleep by itself with the Wi-Fi off, until ${state.wakeAt ?? 'the button'}`)
  }

  /** On battery, with starts unanswered past FROZEN_STARTS: too soon for another one, so the panel can go to sleep. */
  private backingOff(state: AppState, r: AppRuntime, t: number): boolean {
    const extra = r.unanswered - FROZEN_STARTS
    if (extra <= 0 || state.charging === true) return false
    const gap = Math.min(BACKOFF_MAX_MS, 5 * 60_000 * 2 ** (extra - 1))
    const tried = latest(r.kickedAt, r.nudgedAt, r.lookedAt)
    return tried !== null && t - tried < gap
  }

  /**
   * Up now by the button, as far as the server can tell: asleep with the
   * Wi-Fi off (or in the network with a change waiting), settled, and no
   * alarm about to ring or ringing, nor Samsung's refresh.
   */
  private buttonWake(panel: Panel, state: AppState, r: AppRuntime, t: number): boolean {
    if (!state.asleep || (state.standby && !this.apps.pending(panel.id))) return false
    if (this.refreshWake(state, r, t)) return false
    return !(settling(state, t) || nearAlarm(state, t))
  }

  /**
   * Up now for Samsung's daily screen refresh, not an alarm: set right as the
   * panel went to sleep, its clock gains with the Wi-Fi off and passes the
   * refresh's hour and minute about a panel's day before the alarm it rides on.
   */
  private refreshWake(state: AppState, r: AppRuntime, t: number): boolean {
    if (!state.asleep || state.standby || r.refreshFor === null || nearAlarm(state, t)) return false
    const day = 86_400_000 / (1 + (state.clockGain ?? CLOCK_GAIN))
    const slept = state.sleptAt ? Date.parse(state.sleptAt) : null
    for (let moment = r.refreshFor - day; slept !== null && moment > slept; moment -= day) {
      if (moment - REFRESH_BEFORE_MS <= t && t <= moment + REFRESH_AFTER_MS) return true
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

/** Just told to sleep: still going down, or restarted by the launcher as it does. */
function settling(state: AppState, t: number): boolean {
  return state.sleptAt !== null && t - Date.parse(state.sleptAt) < SETTLE_MS
}

/** An alarm about to ring or just rung. */
function nearAlarm(state: AppState, t: number): boolean {
  return alarms(state).some((a) => a - STRAY_BEFORE_MS <= t && t <= a + STRAY_AFTER_MS)
}

function due(last: number | null, every: number, t: number): boolean {
  return last === null || t - last >= every
}

function latest(...times: (number | null)[]): number | null {
  const known = times.filter((x): x is number => x !== null)
  return known.length ? Math.max(...known) : null
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}
