import type { Facts } from './supervisor-facts.js'

/*
 * The supervisor's rules (proposal 05a), Frame's tick and launcher_up as
 * ordered tables: the first rule whose `when` holds decides what is done.
 * The order is the rules' meaning (a later rule may count on an earlier one
 * not holding), kept as Frame has it. Why each rule is there: supervisor.ts.
 */

/** What the supervisor does about a panel; each is one effect in supervisor.ts. */
export type Action =
  /** Deep sleep over MDC: the web runtime is stuck after a reinstall. */
  | 'putDown'
  /** Install and start the app: it is lost. */
  | 'installAndStart'
  /** Start the silent app of an awake panel (or find it asleep by itself). */
  | 'startSilent'
  /** Look over MDC whether the button woke the panel, and start the app if so. */
  | 'lookForButton'
  /** The alarm rang and the app did not ask: start it, quietly; asleep in the network, Wake-on-LAN once. */
  | 'startAfterAlarm'
  /** The launcher asked after an alarm without starting the app: start it. */
  | 'startForLauncher'
  /** The launcher asked and the button woke the panel: start the app. */
  | 'startForButton'
  /** The launcher asked on an awake panel whose app does not run: start it. */
  | 'startUp'
  /** Samsung's screen refresh woke the panel: noted, left alone. */
  | 'leaveForRefresh'
  | 'none'

export interface Rule {
  name: string
  when: (f: Facts) => boolean
  then: Action
}

/** Frame's tick, every few seconds per supervised panel. */
export const TICK_RULES: readonly Rule[] = [
  { name: 'still stuck after a reinstall → deep sleep', when: (f) => f.reinstallStale, then: 'putDown' },
  { name: 'backing off on battery', when: (f) => f.backingOff, then: 'none' },
  { name: 'lost → install and start', when: (f) => f.lost && f.due.install, then: 'installAndStart' },
  { name: 'lost, installed lately', when: (f) => f.lost, then: 'none' },
  { name: 'awake but silent → start', when: (f) => !f.asleep && f.silent && f.due.start && f.silentStartsLeft, then: 'startSilent' },
  { name: 'awake', when: (f) => !f.asleep, then: 'none' },
  { name: 'woke by the button? → look over MDC', when: (f) => f.buttonWake && f.due.buttonLook, then: 'lookForButton' },
  { name: 'alarm rang, no question → start', when: (f) => f.alarmStartDue && f.due.start, then: 'startAfterAlarm' },
]

/** Frame's launcher_up: the launcher fetched sssp_config.xml (a cold boot), and waits for a start. */
export const LAUNCHER_RULES: readonly Rule[] = [
  { name: 'never ran', when: (f) => !f.active, then: 'none' },
  { name: 'heard from lately', when: (f) => f.heardRecently, then: 'none' },
  { name: 'going down', when: (f) => f.goingDown, then: 'none' },
  { name: 'backing off on battery', when: (f) => f.backingOff, then: 'none' },
  { name: 'started lately', when: (f) => !f.due.start, then: 'none' },
  // Awake (Frame's panel_up).
  { name: 'awake, heard from since the server started', when: (f) => !f.asleep && !f.quietSinceStart, then: 'none' },
  { name: 'awake, settling or around an alarm or the refresh', when: (f) => !f.asleep && (f.settling || f.nearAlarm || f.refreshWake), then: 'none' },
  { name: 'up, the app does not run → start', when: (f) => !f.asleep, then: 'startUp' },
  // Asleep.
  { name: "after its last alarm: Tizen's alarm starts the app", when: (f) => f.launcherAlarm !== null && f.selfStartCovers, then: 'none' },
  { name: 'up for its alarm, not started by the launcher → start', when: (f) => f.launcherAlarm !== null, then: 'startForLauncher' },
  { name: "Samsung's screen refresh → left alone", when: (f) => f.refreshWake, then: 'leaveForRefresh' },
  { name: 'woke by the button → start', when: (f) => f.buttonWake, then: 'startForButton' },
]

const NONE: Rule = { name: 'nothing to do', when: () => true, then: 'none' }

/** The first rule that holds (or none). */
export function decide(rules: readonly Rule[], f: Facts): Rule {
  return rules.find((r) => r.when(f)) ?? NONE
}
