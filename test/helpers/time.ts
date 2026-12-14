/** The time zone of Frame's own tests, whose cases are ported here. */
export const TZ = 'Europe/Warsaw'

const format = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
})

function offset(d: Date): number {
  const p = Object.fromEntries(format.formatToParts(d).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(d.getTime() / 1000) * 1000
}

/** A local time in Warsaw, "2026-10-28T19:00" (Frame's `_at`). */
export function at(local: string): Date {
  const guess = new Date(`${local}Z`)
  return new Date(guess.getTime() - offset(new Date(guess.getTime() - offset(guess))))
}
