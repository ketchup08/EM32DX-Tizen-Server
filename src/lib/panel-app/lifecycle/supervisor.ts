import type { AppState } from '../../api-schemas.js'
import type { Panel, PanelRegistry } from '../../panels/registry.js'
import { toIso } from '../../time.js'
import type { PanelApp } from '../../context.js'
import { tryMdc } from '../device/panel-device.js'
import { type Facts, isDue, observe } from './facts.js'
import { type Action, decide, LAUNCHER_RULES, type Rule, TICK_RULES } from './rules.js'
import type { Timings } from '../timings.js'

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
export type SupervisorParts = Pick<PanelApp, 'clock' | 'timings' | 'events' | 'packages' | 'states' | 'device' | 'wol' | 'installer' | 'status'>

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

  /** What the supervisor sees of the panel's app now (lifecycle/facts.ts). */
  private facts(panel: Panel, now: number): Facts {
    const { states, status } = this.app
    const input = {
      state: states.get(panel.id),
      runtime: states.runtime(panel.id),
      schedulerPending: status.schedulerPending(panel.id),
      msUntilSurelyDown: states.msUntilSurelyDown(panel.id, now),
      startedAt: this.startedAt,
      clockGain: this.clockGain,
      now,
    }
    return observe(input, this.timings)
  }

  /** Frame's tick: the first of TICK_RULES that holds. */
  private async check(panel: Panel, now: number): Promise<void> {
    const f = this.facts(panel, now)
    if (f.newlyMissed) {
      const wakeIso = toIso(f.rungAlarm!)
      this.app.states.runtime(panel.id).missed(wakeIso)
      this.log(panel.id, `the app did not wake at ${wakeIso}`)
    }
    await this.act(panel, decide(TICK_RULES, f), f)
  }

  /** Frame's launcher_up: the first of LAUNCHER_RULES that holds. */
  private async launcherUp(panel: Panel, now: number): Promise<void> {
    const runtime = this.app.states.runtime(panel.id)
    const down = this.app.states.msUntilSurelyDown(panel.id, now)
    // Frame's `_look_again`: the launcher asked while the panel goes down. It
    // does at some goToSleep(), and so does a panel woken again at once; look
    // again once it is down for sure, and start it if it is up and no alarm of
    // its plan is due (2026-12-20 21:04:59, 100 s after its sleep).
    if (down > 0 && this.app.states.get(panel.id).asleep) {
      runtime.lookAgainAfter(now + down + 1000)
      this.log(panel.id, `the launcher asked while the panel goes down: looking again in ${Math.ceil((down + 1000) / 1000)} s`)
      return
    }
    runtime.lookAgainOver()
    const f = this.facts(panel, now)
    await this.act(panel, decide(LAUNCHER_RULES, f), f)
  }

  /** Does what the rule says, and logs which rule it was. */
  private async act(panel: Panel, rule: Rule, f: Facts): Promise<void> {
    if (rule.then === 'none') return
    this.log(panel.id, `supervisor: ${rule.name}`)
    await this.effects[rule.then](panel, f)
  }

  /** What each action does: MDC, Wake-on-LAN, and the runtime's notes of the attempts. */
  private readonly effects: Record<Exclude<Action, 'none'>, (panel: Panel, f: Facts) => Promise<void>> = {
    putDown: (panel, f) => this.putDown(panel, f.now),
    installAndStart: async (panel, f) => {
      this.app.states.runtime(panel.id).installTried(f.now)
      await this.installAndStart(panel)
    },
    startSilent: async (panel, f) => {
      this.app.states.runtime(panel.id).silentStartTried(f.now)
      this.log(panel.id, `the app has been silent since ${this.app.states.get(panel.id).seenAt}`)
      if (!(await this.startApp(panel))) this.fellAsleep(panel, f.now)
    },
    lookForButton: async (panel, f) => {
      this.app.states.runtime(panel.id).buttonLooked(f.now)
      await this.startApp(panel, { quiet: true, why: 'woke by the button' })
    },
    startAfterAlarm: async (panel, f) => {
      const runtime = this.app.states.runtime(panel.id)
      const wakeIso = toIso(f.rungAlarm!)
      runtime.startTried(f.now)
      const answered = await this.startApp(panel, { quiet: true, why: `did not ask after its alarm at ${wakeIso}` })
      if (!answered && f.wakeOnLanForAlarm) {
        // Asleep in the network, the panel did not wake at its alarm: the alarm was gone
        // (Frame 2026-11-02). Wake-on-LAN, once for each alarm.
        runtime.wakeOnLanFor(wakeIso)
        this.log(panel.id, `the panel did not wake at its alarm at ${wakeIso}: waking it over the network`)
        await this.app.wol.wakeForChange(panel, `its alarm at ${wakeIso}`, { extra: false })
      }
    },
    startForLauncher: async (panel, f) => {
      this.app.states.runtime(panel.id).startTried(f.now)
      await this.startApp(panel, { why: 'was not started by the launcher after its alarm' })
    },
    startForButton: async (panel, f) => {
      const runtime = this.app.states.runtime(panel.id)
      runtime.startTried(f.now)
      runtime.buttonLooked(f.now)
      await this.startApp(panel, { quiet: true, why: 'woke by the button' })
    },
    startForUnplannedWake: async (panel, f) => {
      const runtime = this.app.states.runtime(panel.id)
      runtime.attendTried(f.now)
      await this.startApp(panel, {
        quiet: true,
        why: 'the panel woke with no alarm of its plan due',
        // The attend is four tries 45 s apart; it does not reinstall here (the
        // lost/install rules do that when the app stays down).
        reinstall: false,
      })
    },
    lookAgain: async (panel, f) => {
      const runtime = this.app.states.runtime(panel.id)
      runtime.lookAgainOver()
      const state = this.app.states.get(panel.id)
      // Frame's `_look_again`: the panel is up and went down for sure; a panel
      // that slept with the Wi-Fi off and is up with no alarm of its plan due
      // gets its app (2026-12-20 21:04:59: woken again as it was going down).
      // Otherwise the launcher's rules decide (an alarm, the button, a refresh).
      if (state.asleep && !state.standby && !f.nearAlarm) {
        runtime.attendTried(f.now)
        await this.startApp(panel, {
          quiet: true,
          why: 'the panel is up after its sleep with no alarm of its plan due',
          reinstall: false,
        })
        return
      }
      await this.launcherUp(panel, f.now)
    },
    startUp: async (panel, f) => {
      this.app.states.runtime(panel.id).startTried(f.now)
      await this.startApp(panel, { why: 'did not run although the panel is up' })
    },
    leaveForRefresh: async () => {}, // the rule's log line says it all
  }

  /**
   * Starts the app (or restarts a hung one) over MDC: the launcher pointed at
   * it again and the Custom source selected. Not when the app asked meanwhile
   * or goes to sleep. After `timings.supervisor.frozenStarts` starts without a question, installs
   * it afresh instead. `quiet`: a panel that does not answer is no news.
   * Whether the panel answered.
   */
  private async startApp(panel: Panel, { quiet = false, why = 'was silent', reinstall = true } = {}): Promise<boolean> {
    const runtime = this.app.states.runtime(panel.id)
    const frozen = reinstall && runtime.unanswered >= this.timings.frozenStarts && isDue(runtime.reinstalledAt, this.timings.reinstallEveryMs, this.app.clock.now())
    if (frozen && (await this.reinstall(panel))) return true
    const questionsAnswered = runtime.questionsAnswered
    const { device } = this.app
    const started = await device.trySession(
      panel,
      async (mdc) => {
        if (runtime.questionsAnswered !== questionsAnswered || this.app.states.msUntilSurelyDown(panel.id, this.app.clock.now()) > 0) return null // asked meanwhile, or going down
        const source = await device.contentSource(mdc)
        await device.startApp(mdc, panel.id)
        return source
      },
      { waking: false },
    )
    if (!started.ok) {
      const down = started.reason === 'unreachable'
      if (!quiet || !down) this.log(panel.id, `could not start the app: ${started.message}`)
      return !down
    }
    const source = started.value
    if (source === null) {
      this.log(panel.id, 'the app asked or goes to sleep: not started')
      return true
    }
    // Started, the launcher asks for the package: no second start for that (as after an install).
    runtime.startSent(this.app.clock.now())
    this.log(panel.id, `the app ${why}: started it over MDC (source was ${source}, ${runtime.unanswered} without an answer)`)
    return true
  }

  /** A new version of the package and the launcher pointed at it: installed afresh and started. Whether the panel took it. */
  private async reinstall(panel: Panel): Promise<boolean> {
    const runtime = this.app.states.runtime(panel.id)
    const took = await this.app.device.trySession(
      panel,
      async (mdc) => {
        const info = this.app.packages.rebuild(panel)
        if (!info) return false
        this.log(panel.id, `the app did not start after ${runtime.unanswered} starts over MDC: installing it again as ${info.version}`)
        runtime.reinstalled(this.app.clock.now())
        await this.app.device.startApp(mdc, panel.id)
        return true
      },
      { waking: false },
    )
    if (took.ok) return took.value
    if (took.reason !== 'unreachable') this.log(panel.id, `could not install the app again: ${took.message}`)
    return false
  }

  /** The panel does not run the app (never did, missed its wake, silent after the starts): installed and started, if it answers. */
  private async installAndStart(panel: Panel): Promise<void> {
    const installed = await tryMdc(() => this.app.installer.install(panel, { waking: false }))
    // Asleep (unreachable): left alone.
    if (!installed.ok && installed.reason !== 'unreachable') this.log(panel.id, `could not start the app: ${installed.message}`)
  }

  /**
   * Still silent `timings.supervisor.downAfterReinstallMs` after a reinstall: the panel's web
   * runtime is stuck (MDC has no restart). Deep sleep over MDC (network
   * standby off, power off): it boots afresh at its next alarm or the button.
   */
  private async putDown(panel: Panel, now: number): Promise<void> {
    this.app.states.runtime(panel.id).reinstallOver()
    const down = await this.app.device.trySession(panel, (mdc) => this.app.device.putToSleep(mdc), { waking: false })
    if (!down.ok) {
      this.log(panel.id, `could not put the panel to sleep: ${down.message}`)
      return
    }
    const state = this.sleptDeep(panel, now, { told: true, since: now })
    this.log(panel.id, `the app stays stuck after a reinstall: the panel sleeps deeply now and boots afresh at its next alarm (${state.wakeAt}) or the button`)
  }

  /**
   * Not told to sleep, silent, and the panel does not answer MDC: it went to
   * sleep by itself (unplugged it sleeps at once; after an alarm or Samsung's
   * screen refresh its auto sleep takes it down, on the charger too), with
   * the Wi-Fi off. Only its alarms (the spare ones on the charger) or the
   * button wake it, and the server looks for it over MDC to start the app.
   */
  private fellAsleep(panel: Panel, now: number): void {
    // Since it was last heard from, at the latest: when exactly it went down is not known.
    const heard = this.app.states.runtime(panel.id).heardAt
    const state = this.sleptDeep(panel, now, { told: false, since: heard !== null && heard <= now ? heard : now })
    this.log(panel.id, `the app fell silent and the panel does not answer: asleep by itself with the Wi-Fi off, until ${state.wakeAt ?? 'the button'}`)
  }

  /**
   * The panel sleeps with the Wi-Fi off (`since`), until its next alarm still
   * to come at `now`. `told`: the server put it down now (sleptAt); else it went
   * down by itself, when exactly is not known.
   */
  private sleptDeep(panel: Panel, now: number, { told, since }: { told: boolean; since: number }): AppState {
    const state = this.app.states.update(panel.id, (s) => {
      s.asleep = true
      s.standby = false
      s.wakes = s.wakes.filter((a) => Date.parse(a) > now)
      s.wakeAt = s.wakes[0] ?? null
      s.sleptAt = told ? toIso(now) : null
    })
    this.app.events.emit({ type: 'panelModeChanged', panelId: panel.id, at: since, mode: 'deep', onBattery: state.charging === false })
    return state
  }
}
