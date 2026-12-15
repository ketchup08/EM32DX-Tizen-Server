/*
 * Standard five-field cron expressions ("minute hour day-of-month month
 * day-of-week"), read in the server's own time zone (TZ, else the system's).
 * Each field takes `*`, numbers, lists (`1,15`), ranges (`1-5`) and steps
 * (`*\/15`, `8-18/2`); day of week is 0-7 with 0 and 7 Sunday. As in cron,
 * when both day fields are restricted a day matching either one counts.
 *
 * Times go in and out as ms since 1970; only inside, where a time is read as
 * a local day, hour and minute, are they Dates.
 */

export class CronError extends Error {}

interface Field {
  min: number
  max: number
}

const FIELDS: Field[] = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week
]

export interface Cron {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  /** Whether the day-of-month and day-of-week fields were `*`. */
  anyDay: boolean
  anyWeekday: boolean
}

function parseField(text: string, { min, max }: Field, name: string): Set<number> {
  const values = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!m) throw new CronError(`${name}: ${JSON.stringify(part)} is not a value, range or step`)
    const from = m[1] === '*' ? min : Number(m[2])
    const to = m[1] === '*' ? max : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? max : from
    const step = m[4] !== undefined ? Number(m[4]) : 1
    if (from < min || to > max || from > to || step < 1) throw new CronError(`${name}: ${part} is outside ${min}-${max}`)
    for (let v = from; v <= to; v += step) values.add(v)
  }
  return values
}

export function parseCron(text: string): Cron {
  const parts = text.trim().split(/\s+/)
  if (parts.length !== 5) throw new CronError('a cron expression has five fields: minute hour day month weekday')
  const [minute, hour, day, month, weekday] = parts as [string, string, string, string, string]
  const weekdays = parseField(weekday, FIELDS[4]!, 'weekday')
  if (weekdays.delete(7)) weekdays.add(0)
  return {
    minutes: parseField(minute, FIELDS[0]!, 'minute'),
    hours: parseField(hour, FIELDS[1]!, 'hour'),
    days: parseField(day, FIELDS[2]!, 'day'),
    months: parseField(month, FIELDS[3]!, 'month'),
    weekdays,
    anyDay: day === '*',
    anyWeekday: weekday === '*',
  }
}

export function isCron(text: string): boolean {
  try {
    parseCron(text)
    return true
  } catch {
    return false
  }
}

function dayMatches(cron: Cron, at: Date): boolean {
  const day = cron.days.has(at.getDate())
  const weekday = cron.weekdays.has(at.getDay())
  if (cron.anyDay) return weekday
  if (cron.anyWeekday) return day
  return day || weekday
}

/** The last minute (ms) at or before `atOrBefore` the expression matches, no earlier than `since`; null when none. */
export function prevRun(cron: Cron, atOrBefore: number, since: number): number | null {
  let t = Math.floor(atOrBefore / 60_000) * 60_000
  const start = since
  while (t >= start) {
    const at = new Date(t)
    // Skip back to the last minute of the day or hour before; never forwards, whatever the clocks do.
    if (!cron.months.has(at.getMonth() + 1) || !dayMatches(cron, at)) {
      t = Math.min(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - 60_000, t - 60_000)
      continue
    }
    if (!cron.hours.has(at.getHours())) {
      t = Math.min(new Date(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours()).getTime() - 60_000, t - 60_000)
      continue
    }
    if (cron.minutes.has(at.getMinutes())) return t
    t -= 60_000
  }
  return null
}

/** The first minute (ms) strictly after `after` the expression matches, no later than `until`; null when none. */
export function nextRun(cron: Cron, after: number, until: number): number | null {
  // Minute by minute in absolute time, read in local time: a week is ~10 000 steps, and clock changes take care of themselves.
  let t = Math.floor(after / 60_000) * 60_000 + 60_000
  const end = until
  while (t <= end) {
    const at = new Date(t)
    // Skip ahead to the next local midnight or hour; never backwards, whatever the clocks do.
    if (!cron.months.has(at.getMonth() + 1) || !dayMatches(cron, at)) {
      t = Math.max(new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime(), t + 60_000)
      continue
    }
    if (!cron.hours.has(at.getHours())) {
      t = Math.max(new Date(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours() + 1).getTime(), t + 60_000)
      continue
    }
    if (cron.minutes.has(at.getMinutes())) return t
    t += 60_000
  }
  return null
}
