import { describe, expect, it } from 'vitest'
import type { PanelWithStatus } from '../../web/src/api.js'
import { panelStatus } from '../../web/src/panel-status.js'

const NOW = Date.parse('2026-12-20T12:00:00')
const IN_AN_HOUR = new Date(NOW + 3_600_000).toISOString()
const MINUTES_AGO = (m: number) => new Date(NOW - m * 60_000).toISOString()

/** A panel status with only what panelStatus() reads: awake, in Wi-Fi sleep mode, nothing under way. */
function panel(state: Record<string, unknown> = {}, more: Record<string, unknown> = {}): PanelWithStatus {
  return {
    status: {
      state: { active: true, asleep: false, standby: true, wakeAt: null, installedAt: '2026-12-01T00:00:00Z', ...state },
      activity: { phase: 'idle', label: 'No activity yet' },
      schedulerPending: false,
      ...more,
    },
  } as unknown as PanelWithStatus
}

const kind = (p: PanelWithStatus) => panelStatus(p, NOW).kind

describe('panelStatus', () => {
  it('awake: the app is up', () => {
    expect(panelStatus(panel(), NOW)).toMatchObject({ kind: 'awake', label: 'Awake', line: 'awake' })
  })

  it('setup: never heard from, installed or not', () => {
    expect(panelStatus(panel({ active: false, installedAt: null }), NOW)).toMatchObject({ kind: 'setup', detail: 'App not installed' })
    expect(panelStatus(panel({ active: false }), NOW)).toMatchObject({ kind: 'setup', detail: 'Installed, not heard from yet' })
  })

  it('working: an activity under way, in its own words', () => {
    const p = panel({ asleep: true, wakeAt: MINUTES_AGO(30) }, { activity: { phase: 'downloading', label: 'Downloading the picture' } })
    expect(panelStatus(p, NOW)).toMatchObject({ kind: 'working', line: 'downloading', detail: 'Downloading the picture' })
  })

  it('asleep in Wi-Fi sleep, deep sleep without the Wi-Fi', () => {
    expect(kind(panel({ asleep: true, wakeAt: IN_AN_HOUR }))).toBe('asleep')
    const deep = panelStatus(panel({ asleep: true, standby: false, wakeAt: IN_AN_HOUR }), NOW)
    expect(deep.kind).toBe('deep')
    expect(deep.detail).toMatch(/^Asleep until \d{2}:\d{2}( [AP]M)?$/)
  })

  it('pending: asleep with a scheduler change it does not have', () => {
    const deep = panelStatus(panel({ asleep: true, standby: false, wakeAt: IN_AN_HOUR }, { schedulerPending: true }), NOW)
    expect(deep).toMatchObject({ kind: 'pending', label: 'Pending' })
    expect(deep.detail).toMatch(/^New schedule at \d{2}:\d{2}( [AP]M)? or on button press$/)
    expect(panelStatus(panel({ asleep: true, wakeAt: IN_AN_HOUR }, { schedulerPending: true }), NOW).detail).toBe('New schedule when it wakes')
  })

  it('late: the wake time more than 5 minutes past', () => {
    expect(kind(panel({ asleep: true, wakeAt: MINUTES_AGO(4) }))).toBe('asleep')
    expect(kind(panel({ asleep: true, wakeAt: MINUTES_AGO(6) }))).toBe('late')
  })

  it('orders the rules: setup, working, late, pending, then sleep', () => {
    const lateAndPending = panel({ asleep: true, standby: false, wakeAt: MINUTES_AGO(30) }, { schedulerPending: true })
    expect(kind(lateAndPending)).toBe('late')
    const workingAndLate = panel({ asleep: true, wakeAt: MINUTES_AGO(30) }, { activity: { phase: 'waking', label: 'Waking the panel' } })
    expect(kind(workingAndLate)).toBe('working')
    const setupAndWorking = panel({ active: false }, { activity: { phase: 'installing', label: 'Installing the app' } })
    expect(kind(setupAndWorking)).toBe('setup')
    // A scheduler change while awake is taken at the next question: no state of its own.
    expect(kind(panel({}, { schedulerPending: true }))).toBe('awake')
  })
})
