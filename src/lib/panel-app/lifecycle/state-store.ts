import type { AppState } from '../../api-schemas.js'
import type { PanelStateRepo } from '../store/panel-state-repo.js'
import type { Timings } from '../timings.js'

/*
 * What the server knows of a panel's app: its state (PanelStateRepo, kept
 * across restarts) and its runtime in memory (for the supervisor).
 */

/**
 * What the server knows of a panel's app between its questions, kept in
 * memory (Frame's PanelApp fields): for the supervisor (supervisor.ts).
 */
export interface AppRuntime {
  /** Questions answered, a change token: a start over MDC is not sent when the app asked meanwhile (the count moved). */
  questionsAnswered: number
  /** The last question or report (ms) but the going-down ones: a long download reports, it does not ask. */
  heardAt: number | null
  /** The app's last "sleep" or "reboot" report (ms): what is heard after it comes from the next wake. */
  wentDownAt: number | null
  /** The app's "sleep" report (ms): the panel is down `timings.wake.downAfterReportMs` later. */
  sleepReportedAt: number | null
  /** That sleep set Tizen's alarm that starts the app at its wake (Wi-Fi off). */
  selfStart: boolean
  /** The time (ms, by the panel's clock) Samsung's daily screen refresh was moved to, from the sleep report. */
  refreshFor: number | null
  /** Starts over MDC (and installs) without a question since. */
  unanswered: number
  /** Starts over MDC of an app silent while awake, since its last question. */
  silentStarts: number
  /** The last start over MDC tried (ms): starts are paced by `timings.supervisor.startEveryMs`. */
  startTriedAt: number | null
  /** The last install and start of a lost app tried (ms): paced by `installEveryMs`. */
  installTriedAt: number | null
  /** The last look over MDC whether the button woke the panel (ms): paced by `buttonLookEveryMs`. */
  buttonLookedAt: number | null
  /** The last reinstall of an app that did not start (ms): paced by `reinstallEveryMs`. */
  reinstalledAt: number | null
  /** Reinstalled and not heard from since. */
  reinstallPending: boolean
  /** The alarm (ISO) Wake-on-LAN went out for when the panel did not wake at it. */
  wokenFor: string | null
  /** The alarm (ISO) the app was last noted to have missed. */
  missedWake: string | null
  /**
   * The unplanned-wake attend (Frame c9d6101's `_attend`): how many starts
   * over MDC it has tried for the current wake, when the last was, and when
   * the four stop (null while the schedule is running, `t` when it is used up).
   */
  attendTries: number
  attendTriedAt: number | null
  attendUntil: number | null
  /** The sleep-time re-check (Frame's `_look_again`): when to look again after the panel is down for sure, null when none is scheduled. */
  lookAgainAt: number | null
}

/** A runtime's data as it starts (for tests that build one by hand). */
export const newRuntime = (): AppRuntime => ({ ...new Runtime() })

/**
 * The runtime as the code sees it: its fields read only, changed through
 * these notes, each named for what happened (search for one to see who
 * changes what).
 */
export interface PanelRuntime extends Readonly<AppRuntime> {
  /** The app asked: it runs, whatever was started or reinstalled for it; what its last sleep report said is of that sleep. */
  asked(t: number): void
  /** A report that is no going down (a long download reports, it does not ask). */
  heard(t: number): void
  /** A "sleep" or "reboot" report: what is heard after it comes from the next wake. */
  wentDown(t: number): void
  /** The "sleep" report: down soon; whether Tizen's alarm starts the app at its wake, and where Samsung's refresh went. */
  sleepReported(t: number, { selfStart, refreshFor }: { selfStart: boolean; refreshFor: number | null }): void
  /** A start over MDC is about to be tried (the supervisor's pacing). */
  startTried(t: number): void
  /** A start for an app silent while awake is about to be tried. */
  silentStartTried(t: number): void
  /** A start (or install) went out over MDC; the launcher's question right after it needs none. */
  startSent(t: number): void
  /** An attend try of the unplanned-wake start (Frame's `_attend`): one of four, 45 s apart. */
  attendTried(t: number): void
  /** The app asked, or the panel went down again: the attend for the wake is over. */
  attendOver(): void
  /** The sleep-time re-check (Frame's `_look_again`) is scheduled for `t`. */
  lookAgainAfter(t: number): void
  /** The scheduled sleep-time re-check is dealt with (done or replaced). */
  lookAgainOver(): void
  /** Looked for over MDC: the button may have woken it. */
  buttonLooked(t: number): void
  /** Installed and started because it is lost. */
  installTried(t: number): void
  /** A new version installed for an app that did not start. */
  reinstalled(t: number): void
  /** The reinstall is dealt with (the panel was put down). */
  reinstallOver(): void
  /** The app missed its wake at `alarm` (ISO). */
  missed(alarm: string): void
  /** Wake-on-LAN went out for `alarm` (ISO), which the panel did not wake at. */
  wakeOnLanFor(alarm: string): void
}

class Runtime implements PanelRuntime {
  questionsAnswered = 0
  heardAt: number | null = null
  wentDownAt: number | null = null
  sleepReportedAt: number | null = null
  selfStart = false
  refreshFor: number | null = null
  unanswered = 0
  silentStarts = 0
  startTriedAt: number | null = null
  installTriedAt: number | null = null
  buttonLookedAt: number | null = null
  reinstalledAt: number | null = null
  reinstallPending = false
  wokenFor: string | null = null
  missedWake: string | null = null
  attendTries = 0
  attendTriedAt: number | null = null
  attendUntil: number | null = null
  lookAgainAt: number | null = null

  asked(t: number): void {
    this.questionsAnswered++
    this.heardAt = t
    this.unanswered = 0
    this.silentStarts = 0
    this.reinstallPending = false
    this.sleepReportedAt = null
    this.selfStart = false
    this.refreshFor = null
    this.attendOver()
  }

  heard(t: number): void {
    this.heardAt = t
  }

  wentDown(t: number): void {
    this.wentDownAt = t
  }

  sleepReported(t: number, { selfStart, refreshFor }: { selfStart: boolean; refreshFor: number | null }): void {
    this.sleepReportedAt = t
    this.selfStart = selfStart
    this.refreshFor = refreshFor
    this.attendOver()  // a new sleep: the wake's attend is over
  }

  startTried(t: number): void {
    this.startTriedAt = t
  }

  silentStartTried(t: number): void {
    this.startTriedAt = t
    this.silentStarts++
  }

  startSent(t: number): void {
    this.unanswered++
    this.startTriedAt = t
  }

  attendTried(t: number): void {
    this.attendTries++
    this.attendTriedAt = t
    if (this.attendTries >= 4) this.attendUntil = t  // used up: the ordinary supervision takes over
  }

  attendOver(): void {
    this.attendTries = 0
    this.attendTriedAt = null
    this.attendUntil = null
  }

  lookAgainAfter(t: number): void {
    this.lookAgainAt = t
  }

  lookAgainOver(): void {
    this.lookAgainAt = null
  }

  buttonLooked(t: number): void {
    this.buttonLookedAt = t
  }

  installTried(t: number): void {
    this.installTriedAt = t
  }

  reinstalled(t: number): void {
    this.reinstalledAt = t
    this.reinstallPending = true
    this.unanswered = 0
  }

  reinstallOver(): void {
    this.reinstallPending = false
  }

  missed(alarm: string): void {
    this.missedWake = alarm
  }

  wakeOnLanFor(alarm: string): void {
    this.wokenFor = alarm
  }
}

export class PanelStateStore {
  private readonly runtimes = new Map<string, Runtime>()

  constructor(
    private readonly repo: PanelStateRepo,
    private readonly timings: Timings['wake'],
  ) {}

  /** The app's state. */
  get(panelId: string): AppState {
    return this.repo.get(panelId)
  }

  save(panelId: string, state: AppState): void {
    this.repo.put(panelId, state)
  }

  /** Changes the panel's stored state (the supervisor's notes: asleep by itself, put down). */
  update(panelId: string, change: (state: AppState) => void): AppState {
    const state = this.get(panelId)
    change(state)
    this.save(panelId, state)
    return state
  }

  /** The panel's app as the server knows it between questions (in memory). */
  runtime(panelId: string): PanelRuntime {
    let runtime = this.runtimes.get(panelId)
    if (!runtime) this.runtimes.set(panelId, (runtime = new Runtime()))
    return runtime
  }

  /**
   * Milliseconds until a panel told to sleep is down for sure (`wake.goingDownMs`
   * after the sleep answer, `wake.downAfterReportMs` after the app's sleep
   * report); 0 when it is not going down.
   */
  msUntilSurelyDown(panelId: string, now: number): number {
    const state = this.get(panelId)
    const runtime = this.runtime(panelId)
    const ends = [
      state.asleep && state.sleptAt ? Date.parse(state.sleptAt) + this.timings.goingDownMs : 0,
      runtime.sleepReportedAt !== null ? runtime.sleepReportedAt + this.timings.downAfterReportMs : 0,
    ]
    return Math.max(0, ...ends.map((end) => end - now))
  }
}
