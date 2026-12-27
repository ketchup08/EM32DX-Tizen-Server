/** What a call of the panel's API gave: its value (null for none), or why it threw. */
export type Result<T = unknown> = { ok: true; value: T | null; error?: undefined } | { ok: false; error: string; value?: undefined };

export function call<T>(fn: () => T): Result<T> {
  try {
    const value = fn();
    return { ok: true, value: value === undefined ? null : value };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// Why something failed: Tizen's errors carry a message, others are text.
export function reason(error?: { message?: string }): string {
  return String(error && error.message ? error.message : error);
}
