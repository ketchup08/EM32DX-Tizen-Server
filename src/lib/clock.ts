/*
 * Where the server's logic gets the time and its timers from: the system's
 * (systemClock), or a clock a test moves by hand (test/helpers/fake-clock.ts).
 * Time is ms since 1970.
 */

/** Stops a timer; calling it again does nothing. */
export type Cancel = () => void

export interface Clock {
  /** Now, in ms since 1970. */
  now(): number
  /** Runs `fn` once, `ms` from now. Does not keep the process alive. */
  setTimeout(fn: () => void, ms: number): Cancel
  /** Runs `fn` every `ms`. Does not keep the process alive. */
  setInterval(fn: () => void, ms: number): Cancel
  /** Resolves `ms` from now. */
  sleep(ms: number): Promise<void>
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms)
    handle.unref?.()
    return () => clearTimeout(handle)
  },
  setInterval(fn, ms) {
    const handle = setInterval(fn, ms)
    handle.unref?.()
    return () => clearInterval(handle)
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}
