import type { Cancel, Clock } from '../../src/lib/clock.js'

interface Timer {
  id: number
  at: number
  every: number | null
  fn: () => void
}

/**
 * A clock that only moves when a test says so (`advance`, `set`). Its timers
 * run in time order as it passes them, each with its own time as now.
 */
export class FakeClock implements Clock {
  private time: number
  private timers: Timer[] = []
  private nextId = 1

  constructor(start: Date | number = 0) {
    this.time = typeof start === 'number' ? start : start.getTime()
  }

  now(): number {
    return this.time
  }

  setTimeout(fn: () => void, ms: number): Cancel {
    return this.add(fn, ms, null)
  }

  setInterval(fn: () => void, ms: number): Cancel {
    return this.add(fn, ms, Math.max(1, ms))
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.setTimeout(resolve, ms))
  }

  /** Moves the clock to `time` without running the timers on the way (they run at the next advance). */
  set(time: Date | number): void {
    this.time = typeof time === 'number' ? time : time.getTime()
  }

  /** Moves the clock `ms` ahead, running every timer due on the way, and what their promises started. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms
    for (;;) {
      const due = this.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
      if (!due) break
      this.time = Math.max(this.time, due.at)
      if (due.every === null) this.timers = this.timers.filter((t) => t !== due)
      else due.at += due.every
      due.fn()
      await flush()
    }
    this.time = end
    await flush()
  }

  /** The timers waiting. */
  get pending(): number {
    return this.timers.length
  }

  private add(fn: () => void, ms: number, every: number | null): Cancel {
    const timer: Timer = { id: this.nextId++, at: this.time + Math.max(0, ms), every, fn }
    this.timers.push(timer)
    return () => {
      this.timers = this.timers.filter((t) => t !== timer)
    }
  }
}

/** Lets promises that are already settled run their callbacks. */
async function flush(): Promise<void> {
  // As many turns as a chain of async functions may take (the panel's app).
  for (let i = 0; i < 30; i++) await Promise.resolve()
}
