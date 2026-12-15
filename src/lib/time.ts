/*
 * Times as the server stores and sends them: ISO 8601 in UTC, to the second
 * ("2026-12-15T07:00:00Z").
 *
 * No Node imports: the web UI may use it too.
 */

/** A time (a Date, or ms since 1970) as stored: ISO in UTC, without milliseconds. */
export function toIso(time: Date | number): string {
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** Now, as stored. */
export function nowIso(): string {
  return toIso(Date.now())
}
