import { describe, expect, it } from 'vitest'
import type { Facts } from '../../../src/lib/panel-app/lifecycle/facts.js'
import { decide, LAUNCHER_RULES, TICK_RULES } from '../../../src/lib/panel-app/lifecycle/rules.js'

/** An awake panel whose app runs, heard from lately, nothing due or going on. */
function facts(change: Partial<Omit<Facts, 'due'>> & { due?: Partial<Facts['due']> } = {}): Facts {
  const { due, ...rest } = change
  return {
    now: 0,
    active: true,
    asleep: false,
    standby: false,
    silent: false,
    rungAlarm: null,
    missed: false,
    newlyMissed: false,
    lost: false,
    reinstallStale: false,
    backingOff: false,
    buttonWake: false,
    refreshWake: false,
    unplannedWake: false,
    lookAgainDue: false,
    settling: false,
    nearAlarm: false,
    goingDown: false,
    heardRecently: false,
    quietSinceStart: false,
    silentStartsLeft: true,
    frozen: false,
    attendRunning: false,
    alarmStartDue: false,
    wakeOnLanForAlarm: false,
    launcherAlarm: null,
    selfStartCovers: false,
    ...rest,
    due: { start: true, install: true, buttonLook: true, reinstall: true, attend: true, ...due },
  }
}

const tick = (f: Facts) => decide(TICK_RULES, f).then
const launcher = (f: Facts) => decide(LAUNCHER_RULES, f).then

describe('the tick', () => {
  it('keeps Frame’s order', () => {
    expect(TICK_RULES.map((r) => r.then)).toEqual(['lookAgain', 'putDown', 'none', 'installAndStart', 'none', 'startForUnplannedWake', 'startSilent', 'none', 'lookForButton', 'startAfterAlarm'])
  })

  it('decides by the first rule that holds', () => {
    expect(tick(facts())).toBe('none')
    expect(tick(facts({ reinstallStale: true, backingOff: true, lost: true }))).toBe('putDown')
    expect(tick(facts({ backingOff: true, lost: true }))).toBe('none')
    expect(tick(facts({ lost: true }))).toBe('installAndStart')
    expect(tick(facts({ lost: true, due: { install: false } }))).toBe('none')
    expect(tick(facts({ silent: true }))).toBe('startSilent')
    expect(tick(facts({ silent: true, silentStartsLeft: false }))).toBe('none')
    expect(tick(facts({ silent: true, due: { start: false } }))).toBe('none')
    // A wake that is no plan check gets the app, up to the attend's tries.
    expect(tick(facts({ asleep: true, unplannedWake: true }))).toBe('startForUnplannedWake')
    expect(tick(facts({ asleep: true, unplannedWake: true, heardRecently: true }))).toBe('none')
    expect(tick(facts({ asleep: true, unplannedWake: true, due: { attend: false } }))).toBe('none')
    expect(tick(facts({ asleep: true, unplannedWake: true, frozen: true }))).toBe('startForUnplannedWake')
    // Frozen (two unanswered starts) and awake: the reinstall path, not the attend.
    expect(tick(facts({ asleep: false, unplannedWake: true, frozen: true }))).toBe('none')
    // A plan check (a power-saving check) is left alone.
    expect(tick(facts({ asleep: true, nearAlarm: true, unplannedWake: false }))).toBe('none')
    // An awake panel is the silent/app-start path, not the attend.
    expect(tick(facts({ asleep: false, unplannedWake: true }))).toBe('none')
    // Asleep.
    expect(tick(facts({ asleep: true, buttonWake: true, alarmStartDue: true }))).toBe('lookForButton')
    expect(tick(facts({ asleep: true, buttonWake: true, alarmStartDue: true, due: { buttonLook: false } }))).toBe('startAfterAlarm')
    expect(tick(facts({ asleep: true, alarmStartDue: true, due: { start: false } }))).toBe('none')
    // Awake: never the asleep rules.
    expect(tick(facts({ buttonWake: true, alarmStartDue: true }))).toBe('none')
  })
})

describe('the launcher’s question', () => {
  it('keeps Frame’s order', () => {
    expect(LAUNCHER_RULES.map((r) => r.then)).toEqual(['none', 'none', 'none', 'none', 'none', 'none', 'none', 'startUp', 'none', 'startForLauncher', 'startForUnplannedWake', 'leaveForRefresh', 'startForButton'])
  })

  it('starts an awake panel’s app that has been quiet, unless it settles or an alarm is near', () => {
    expect(launcher(facts({ quietSinceStart: true }))).toBe('startUp')
    expect(launcher(facts())).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, settling: true }))).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, nearAlarm: true }))).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, heardRecently: true }))).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, active: false }))).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, goingDown: true }))).toBe('none')
    expect(launcher(facts({ quietSinceStart: true, due: { start: false } }))).toBe('none')
  })

  it('starts an asleep panel’s app after its alarm (unless Tizen’s alarm does), for the button and any unplanned wake, never for a plan check', () => {
    expect(launcher(facts({ asleep: true, launcherAlarm: 1 }))).toBe('startForLauncher')
    expect(launcher(facts({ asleep: true, launcherAlarm: 1, selfStartCovers: true }))).toBe('none')
    // A refresh or an old-plan alarm is no plan check: the app is attended.
    expect(launcher(facts({ asleep: true, refreshWake: true, unplannedWake: true }))).toBe('startForUnplannedWake')
    expect(launcher(facts({ asleep: true, unplannedWake: true }))).toBe('startForUnplannedWake')
    // A power-saving check (near an alarm of the plan) is left alone.
    expect(launcher(facts({ asleep: true, nearAlarm: true, unplannedWake: false, refreshWake: false, buttonWake: false }))).toBe('none')
    // The refresh exclusion still holds when the attend is not due (started lately).
    expect(launcher(facts({ asleep: true, refreshWake: true, unplannedWake: true, due: { attend: false } }))).toBe('leaveForRefresh')
    expect(launcher(facts({ asleep: true, buttonWake: true }))).toBe('startForButton')
    expect(launcher(facts({ asleep: true }))).toBe('none')
  })
})
