/*
 * Every timing (and the few limits next to them) the panel's app, the server's
 * answers and the supervisor go by, in one place, grouped by what they are
 * for. Most come from Frame (server/src/frame_server/panel_app.py, power.py)
 * or from experiments on the EM32DX, with their reasons.
 *
 * Services take a `Timings` (TIMINGS by default); tests pass a few changed
 * values with `withTimings`.
 */

const SEC = 1_000
const MIN = 60 * SEC
const HOUR = 60 * MIN

export const TIMINGS = {
  /** The app's questions. */
  answer: {
    /** On the charger the app stays awake and asks this often (seconds). */
    pollS: 10,
    /** The next wake is too close to sleep for, or a download goes on: ask again after this at least (seconds). */
    retryS: 15,
  },

  sleep: {
    /** JS keeps running up to ~130 s after goToSleep(), and an alarm due before the panel is really down is lost: never sleep for less. */
    minMs: 5 * MIN,
    /** An entry due this soon is this wake's (alarms ring early, the clock runs fast): no new wake for it. */
    earlyMs: 3 * MIN,
    /** ...and in deep sleep, where the clock gains most and every wake is a cold boot (~4 min up). */
    earlyDeepMs: 15 * MIN,
  },

  /**
   * Unplugged, the panel sleeps at once without the Wi-Fi and without a word
   * to the app: so on the charger the app keeps spare alarms (in deep sleep
   * just its next wake) at every half hour, at least `leadMs` ahead, and
   * unplugged the next one wakes it.
   */
  spare: {
    everyMs: 30 * MIN,
    leadMs: 5 * MIN,
    count: 2,
  },
  /**
   * Holding the app up past something the current plan does not cover (Frame
   * 434062, 98e80a): an alarm set on the panel from an older plan, or the
   * minute Samsung's own screen refresh is at when the plan does not ride on
   * it. The app stays up until it has passed them, so a plan change or a
   * refresh the panel still has queued does not wake it on a stale alarm or
   * draw the old picture a second time.
   */
  hold: {
    /** Hold at most this long past now: an old alarm further off does not keep the app up. */
    mostMs: 15 * MIN,
    /** An alarm this far in the past has rung; the one that just rang is not an old alarm. */
    pastMs: 1 * MIN,
    /** An alarm this close ahead — or the one the panel just woke at — is its wake, not an old alarm. */
    rungAheadMs: 2 * MIN,
    /** Where a hold parks the panel's own screen refresh: 12 h out, so it never redraws after the change. */
    parkMs: 12 * HOUR,
    /**
     * How long past an alarm (or the refresh minute) the app stays: when the
     * panel's clock was set back a minute comes round twice, and both
     * occurrences have to pass before it can sleep (Frame c9d6101's
     * REFRESH_PAST; the app holds until the duplicated minute + 90 s).
     */
    tailMs: 90 * SEC,
  },
  /**
   * Snapping the planned alarm onto Samsung's refresh minute when it is this
   * close (Frame 98e80a): the alarm and the refresh are then one event, so a
   * usual day needs no stay and no second draw.
   */
  snap: { sameMinuteMs: 60 * SEC },

  /**
   * The panel's clock (the one its alarms go by) gains asleep with the Wi-Fi
   * off: ~0.76 % until its "clock" reports teach the rate. Each such alarm is
   * set later by what the clock gains until then, and `alarmLeadMs` early.
   */
  clock: {
    gain: 0.0076,
    /** A "clock" report counts for the rate only this long after the clock was last set. */
    learnAfterMs: 6 * HOUR,
    /** A rate beyond this is a wrong reading. */
    gainMax: 0.03,
    /** The app sets the clock right as it goes to sleep when it is this far off. */
    setOffMs: 2 * MIN,
    alarmLeadMs: 30 * SEC,
  },

  /** A reboot for a newer package that did not happen is asked again `retryMs` later, at most `tries` times. */
  reboot: {
    retryMs: 10 * MIN,
    tries: 3,
  },

  /**
   * A url entry's picture is downloaded when the panel asks for it: the answer
   * waits `waitMs` for it at most (the app gives up on an answer after 15 s).
   * A slower download goes on, up to `timeoutMs`, and the panel is told to ask
   * again meanwhile rather than sleep. One that failed is tried again
   * `retryMs` later at the earliest.
   */
  fetch: {
    waitMs: 10 * SEC,
    timeoutMs: 60 * SEC,
    retryMs: 60 * SEC,
    maxBytes: 40 * 1024 * 1024,
  },

  wake: {
    /**
     * A panel asleep in Wi-Fi standby on battery answered 60 s to 2.5 min into
     * a burst of one magic packet a second (Frame, E13), and not to a single
     * one (2026-12-14: woken 14 s into a burst after a lone packet did
     * nothing): keep sending every `everyMs` until its app asks, for
     * `burstMs` at most.
     */
    everyMs: 1 * SEC,
    burstMs: 3 * MIN,
    /**
     * Told to sleep, the app's JS runs on up to ~130 s after goToSleep() (and
     * it may first wait a minute for a refresh): magic packets or a start over
     * MDC in that time race the sleep (Frame 2026-10-30/11-01: the app never
     * asked again). Nothing is sent `goingDownMs` after a sleep answer, or
     * `downAfterReportMs` after the app's sleep report.
     */
    goingDownMs: 3 * MIN,
    downAfterReportMs: 150 * SEC,
  },

  /** An MDC session with a panel that does not answer: connected again every `retryMs` for `wakeWindowMs`, magic packets meanwhile (on battery it answers 1-3 min into them, Frame E13). */
  mdc: {
    retryMs: 5 * SEC,
    wakeWindowMs: 3 * MIN + 10 * SEC,
  },

  /** The supervisor (supervisor.ts, Frame's tick). */
  supervisor: {
    /** How often each panel is looked at. */
    tickMs: 5 * SEC,
    /** Awake and not heard from this long: the app hung or quit. */
    silentAfterMs: 3 * MIN,
    /** That many starts for a silent app, then it counts as lost. */
    silentStarts: 3,
    /** No word from the app this long after its alarm: the wake was missed. */
    missedAfterMs: 15 * MIN,
    /** Asleep: started this long after its alarm when it did not ask, then every `startEveryMs`. */
    startAfterAlarmMs: 1 * MIN,
    startEveryMs: 2 * MIN,
    /** Lost (never ran, missed its wake, silent after the starts): installed and started this often. */
    installEveryMs: 5 * MIN,
    /** Asleep with the Wi-Fi off (or with a change waiting): looked for over MDC this often, the button may have woken it. */
    buttonLookEveryMs: 1 * MIN,
    /** Awake, the app is heard from at least this often. */
    heardEveryMs: 90 * SEC,
    /** The launcher asks this long before an alarm's time at most (alarms ring early). */
    ringEarlyMs: 2 * MIN,
    /** Just told to sleep: still going down, or restarted by the launcher as it does. */
    settleMs: 5 * MIN,
    /** Around an alarm: up for it, not for the button. */
    strayBeforeMs: 2 * MIN,
    strayAfterMs: 12 * MIN,
    /** Around Samsung's daily screen refresh: up for it, left alone. */
    refreshBeforeMs: 2 * MIN,
    refreshAfterMs: 7 * MIN,
    /**
     * A wake that is no plan check (Samsung's refresh, an alarm of an older
     * plan, the panel coming up without its app) gets the app started (Frame
     * c9d6101's `_attend`): this many starts over MDC, this far apart, and
     * then it stops and the ordinary supervision takes over.
     */
    attendTries: 4,
    attendEveryMs: 45 * SEC,
    /** That many starts acknowledged without a question: installed afresh, at most every `reinstallEveryMs`. */
    frozenStarts: 2,
    reinstallEveryMs: 30 * MIN,
    /** Still silent this long after the reinstall: put into deep sleep. */
    downAfterReinstallMs: 10 * MIN,
    /** On battery, starts without answer past `frozenStarts` space out: `backoffFirstMs`, doubling, up to `backoffMaxMs`. */
    backoffFirstMs: 5 * MIN,
    backoffMaxMs: 1 * HOUR,
  },
} as const

type Widen<T> = { -readonly [K in keyof T]: T[K] extends number ? number : Widen<T[K]> }

export type Timings = Readonly<Widen<typeof TIMINGS>>

/** Some timings changed, by group (for tests). */
export type TimingsChange = { [G in keyof Timings]?: Partial<Timings[G]> }

/** TIMINGS with some values changed. */
export function withTimings(change: TimingsChange = {}): Timings {
  const merged = {} as Record<string, unknown>
  for (const group of Object.keys(TIMINGS) as (keyof Timings)[]) merged[group] = { ...TIMINGS[group], ...change[group] }
  return merged as Timings
}
