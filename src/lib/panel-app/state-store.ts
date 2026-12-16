import type { AppState } from '../api-schemas.js'
import type { PanelStateRepo } from './store/panel-state-repo.js'
import type { Timings } from './timings.js'

/*
 * What the server knows of a panel's app: its state (PanelStateRepo, kept
 * across restarts) and its runtime in memory (for the supervisor).
 */

/**
 * What the server knows of a panel's app between its questions, kept in
 * memory (Frame's PanelApp fields): for the supervisor (supervisor.ts).
 */
export interface AppRuntime {
  /** Questions answered: a start over MDC is not sent when the app asked meanwhile. */
  contacts: number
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
  silentKicks: number
  kickedAt: number | null
  nudgedAt: number | null
  lookedAt: number | null
  reinstalledAt: number | null
  /** Reinstalled and not heard from since. */
  reinstallPending: boolean
  /** The alarm (ISO) Wake-on-LAN went out for when the panel did not wake at it. */
  wokenFor: string | null
  /** The alarm (ISO) the app was last noted to have missed. */
  missedWake: string | null
}

export const newRuntime = (): AppRuntime => ({
  contacts: 0,
  heardAt: null,
  wentDownAt: null,
  sleepReportedAt: null,
  selfStart: false,
  refreshFor: null,
  unanswered: 0,
  silentKicks: 0,
  kickedAt: null,
  nudgedAt: null,
  lookedAt: null,
  reinstalledAt: null,
  reinstallPending: false,
  wokenFor: null,
  missedWake: null,
})

export class PanelStateStore {
  private readonly runtimes = new Map<string, AppRuntime>()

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
  runtime(panelId: string): AppRuntime {
    let runtime = this.runtimes.get(panelId)
    if (!runtime) this.runtimes.set(panelId, (runtime = newRuntime()))
    return runtime
  }

  /**
   * Milliseconds until a panel told to sleep is down for sure (`wake.goingDownMs`
   * after the sleep answer, `wake.downAfterReportMs` after the app's sleep
   * report); 0 when it is not going down.
   */
  downIn(panelId: string, now: number): number {
    const state = this.get(panelId)
    const runtime = this.runtime(panelId)
    const ends = [
      state.asleep && state.sleptAt ? Date.parse(state.sleptAt) + this.timings.goingDownMs : 0,
      runtime.sleepReportedAt !== null ? runtime.sleepReportedAt + this.timings.downAfterReportMs : 0,
    ]
    return Math.max(0, ...ends.map((end) => end - now))
  }
}
