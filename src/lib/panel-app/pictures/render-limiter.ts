/**
 * How many previews may render at once, and how many may wait. A preview is
 * heavy: the full-size picture first (which is what costs the memory), then a
 * resize to the width the web UI asked for. The web UI can ask for many at
 * once (a playlist with many entries, every panel on the home screen, opening
 * a panel), so a burst is queued up to a depth and, past it, refused with 503
 * instead of being allowed to exhaust the memory and 500.
 *
 * The limit is per process: the server runs one node process (see
 * docker-compose.yml), so the number is what one process may render at once.
 */

export interface PreviewLimits {
  /** Renders allowed at the same time. */
  concurrency: number
  /** Requests allowed to wait when every slot is taken; beyond that, 503. */
  queue: number
}

/** Low defaults for weak hardware; override with PREVIEW_CONCURRENCY / PREVIEW_QUEUE. */
export const DEFAULT_PREVIEW_LIMITS: PreviewLimits = { concurrency: 2, queue: 16 }

/** PREVIEW_CONCURRENCY and PREVIEW_QUEUE, with the defaults above. */
export function previewLimits(env: NodeJS.ProcessEnv = process.env): PreviewLimits {
  return {
    concurrency: count(env.PREVIEW_CONCURRENCY, DEFAULT_PREVIEW_LIMITS.concurrency, 1),
    queue: count(env.PREVIEW_QUEUE, DEFAULT_PREVIEW_LIMITS.queue, 0),
  }
}

function count(value: string | undefined, fallback: number, min: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= min ? Math.floor(parsed) : fallback
}

/** The reason a preview was refused: the queue is full, not that the render failed. */
export class PreviewBusyError extends Error {
  /** Seconds a client should wait before asking again (the Retry-After header). */
  readonly retryAfter = '2'

  constructor() {
    super('preview queue full')
  }
}

/**
 * A process-wide semaphore with a bounded queue. `acquire` resolves true when a
 * slot was taken (now, or by a waiter that a release just handed it to) and
 * false when the queue is full; `release` gives the slot to the next waiter,
 * if any, or frees it. Releasing in a `finally` is what makes a failing render
 * hand its slot on instead of deadlocking the queue.
 */
export class PreviewLimiter {
  readonly concurrency: number
  readonly queue: number
  #active = 0
  #waiters: Array<() => void> = []
  #peak = 0

  constructor({ concurrency, queue }: PreviewLimits) {
    this.concurrency = concurrency
    this.queue = queue
  }

  get active() {
    return this.#active
  }

  get queued() {
    return this.#waiters.length
  }

  /** The most that was ever inside at once (for logs and tests). */
  get peak() {
    return this.#peak
  }

  async acquire(): Promise<boolean> {
    if (this.#active < this.concurrency) {
      this.#take()
      return true
    }
    if (this.#waiters.length >= this.queue) return false
    await new Promise<void>((resolve) => this.#waiters.push(resolve))
    return true
  }

  release(): void {
    const next = this.#waiters.shift()
    if (next) next() // the slot moves to the waiter; the count stays
    else this.#active -= 1
  }

  #take() {
    this.#active += 1
    this.#peak = Math.max(this.#peak, this.#active)
  }
}