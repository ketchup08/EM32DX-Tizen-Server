/**
 * Work one at a time per key: each run starts once the one before it with
 * the same key has ended (resolved or failed), runs with other keys go on at
 * the same time. Used for the MDC sessions, one per panel (the panel takes
 * one at a time and holds a dead one up to a minute).
 */
export class Serial<K> {
  /** The end of the last run queued per key; gone once it has ended and nothing came after it. */
  private readonly tails = new Map<K, Promise<void>>()

  run<T>(key: K, work: () => Promise<T>): Promise<T> {
    const run = (this.tails.get(key) ?? Promise.resolve()).then(work)
    const tail = run.then(
      () => {},
      () => {},
    )
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return run
  }

  /** Whether a run is going on or waiting for `key`. */
  busy(key: K): boolean {
    return this.tails.has(key)
  }
}
