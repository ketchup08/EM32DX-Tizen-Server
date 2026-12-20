/*
 * A panel's battery estimate (src/lib/panel-app/battery/model.ts) as the
 * battery card shows it: the level, how long it lasts, and one row for each
 * thing that costs battery in a day, with how well its cost is known.
 */
import type { PanelWithStatus } from './api'

export type BatteryEstimate = NonNullable<PanelWithStatus['status']['battery']>
type BatteryLine = BatteryEstimate['day']['lines'][number]

/** How well a cost is known: measured, partly, or still the assumption. */
export type Confidence = 'measured' | 'partly' | 'assumed'

export interface BatteryRow {
  label: string
  /** Hours for the sleeps ('20 h'), else times a day ('6×'). */
  perDay: string
  /** Percent of the battery a day. */
  cost: string
  confidence: Confidence
}

export interface BatteryFigures {
  /** The level now: estimated while asleep, else the last reading. */
  value: number
  /** 'About 3.4 days left (2.9–3.6)', or what a full battery lasts on the charger. */
  days: string
  rows: BatteryRow[]
  /** 'About 21.0 % a day at the scheduler set.' */
  note: string
}

export const LINE_TITLES: Record<BatteryLine['kind'], string> = {
  standby: 'Asleep, Wi-Fi on',
  deep: 'Asleep, Wi-Fi off',
  changes: 'Picture changes',
  wakes: 'Wakes, no new picture',
  sends: 'Wakes for a changed scheduler',
}

/** '0.85 %' under one percent, else '6.6 %'. */
export const percent = (v: number): string => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} %`

const hourly = (line: BatteryLine) => line.kind === 'standby' || line.kind === 'deep'

/** How well the costs behind a line are known: the least known of them. */
export function confidenceOf(line: BatteryLine, learnt: BatteryEstimate['costs']['learnt']): Confidence {
  const v =
    line.kind === 'standby' ? learnt.standby : line.kind === 'deep' ? learnt.deep : line.kind === 'wakes' ? learnt.wake : Math.min(learnt.wake, learnt.change)
  return v >= 0.6 ? 'measured' : v >= 0.2 ? 'partly' : 'assumed'
}

/** The battery card's figures; `reading` is the app's last read level, for when there is no estimate of it. */
export function batteryFigures(b: BatteryEstimate, reading: number | null): BatteryFigures {
  return {
    value: b.level ?? reading ?? 0,
    days:
      b.days !== null
        ? `About ${b.days} days left (${b.daysLow}–${b.daysHigh})`
        : `On the charger · a full battery lasts about ${b.fullDays} days (${b.fullDaysLow}–${b.fullDaysHigh})`,
    rows: b.day.lines.map((line) => ({
      label: LINE_TITLES[line.kind],
      perDay: hourly(line) ? `${line.count} h` : `${line.count}×`,
      cost: percent(line.cost),
      confidence: confidenceOf(line, b.costs.learnt),
    })),
    note: `About ${percent(b.perDay)} a day at the scheduler set.`,
  }
}
