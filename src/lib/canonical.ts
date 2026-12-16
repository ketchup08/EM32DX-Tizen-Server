/*
 * JSON with the keys sorted at every level: the same value gives the same
 * text whatever order its keys were built in. For comparing values (two
 * schedulers, two sets of render options) and for hashing them (render
 * names). No imports: the web UI uses it too.
 */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}
