import { describe, expect, it } from 'vitest'
import { batteryFigures, type BatteryEstimate, percent } from '../../web/src/panel-battery.js'

/** An estimate with only what batteryFigures() reads: on battery, the costs partly learnt. */
function estimate(more: Partial<BatteryEstimate> = {}): BatteryEstimate {
  return {
    perDay: 21.04,
    days: 3.4,
    daysLow: 2.9,
    daysHigh: 3.6,
    fullDays: 4.8,
    fullDaysLow: 4.1,
    fullDaysHigh: 5.2,
    level: null,
    costs: { learnt: { standby: 0.8, deep: 0, wake: 0.3, change: 0.1 } },
    day: {
      lines: [
        { kind: 'standby', count: 20, each: 0.3, cost: 6 },
        { kind: 'deep', count: 2, each: 0.01, cost: 0.02 },
        { kind: 'changes', count: 6, each: 1.1, cost: 6.6 },
        { kind: 'wakes', count: 2, each: 0.4, cost: 0.8 },
      ],
    },
    ...more,
  } as unknown as BatteryEstimate
}

describe('batteryFigures', () => {
  it('shows the days left on battery, and the cost a day', () => {
    const f = batteryFigures(estimate(), 72)
    expect(f.value).toBe(72)
    expect(f.days).toBe('About 3.4 days left (2.9–3.6)')
    expect(f.note).toBe('About 21.0 % a day at the scheduler set.')
  })

  it('on the charger: what a full battery lasts', () => {
    expect(batteryFigures(estimate({ days: null, daysLow: null, daysHigh: null }), 100).days).toBe(
      'On the charger · a full battery lasts about 4.8 days (4.1–5.2)',
    )
  })

  it('prefers the estimated level while asleep', () => {
    expect(batteryFigures(estimate({ level: 64 }), 72).value).toBe(64)
    expect(batteryFigures(estimate(), null).value).toBe(0)
  })

  it('one row a line: hours for the sleeps, times for the rest, and how well each is known', () => {
    expect(batteryFigures(estimate(), 72).rows).toEqual([
      { label: 'Asleep, Wi-Fi on', perDay: '20 h', cost: '6.0 %', confidence: 'measured' },
      { label: 'Asleep, Wi-Fi off', perDay: '2 h', cost: '0.02 %', confidence: 'assumed' },
      // A change costs a wake and the drawing: the lesser known of the two.
      { label: 'Picture changes', perDay: '6×', cost: '6.6 %', confidence: 'assumed' },
      { label: 'Wakes, no new picture', perDay: '2×', cost: '0.80 %', confidence: 'partly' },
    ])
  })
})

describe('percent', () => {
  it('two decimals under one percent, else one', () => {
    expect(percent(0.456)).toBe('0.46 %')
    expect(percent(12.34)).toBe('12.3 %')
  })
})
