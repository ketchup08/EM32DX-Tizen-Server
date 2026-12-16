/*
 * What happened in the panel app, announced by the service it happened in;
 * what follows is wired in one place (panelApp() in src/lib/context.ts). A
 * producer does not know its consumers: the scheduler editor does not know
 * that a change wakes the panel.
 */

export type PanelEvent =
  /** The configured scheduler was edited (`what`: for the log, e.g. "a new scheduler entry"). */
  { type: 'schedulerChanged'; panelId: string; what: string }

export type PanelEventType = PanelEvent['type']
export type PanelEventOf<T extends PanelEventType> = Extract<PanelEvent, { type: T }>
type Subscriber<T extends PanelEventType> = (e: PanelEventOf<T>) => void | Promise<void>

export class PanelEvents {
  private readonly subscribers = new Map<PanelEventType, Subscriber<PanelEventType>[]>()

  /** A subscriber's error, sync or async, goes here and does not stop the others. */
  constructor(private readonly log: (panelId: string, message: string) => void = () => {}) {}

  /** `fn` runs on every `type` event, after those subscribed before it. */
  on<T extends PanelEventType>(type: T, fn: Subscriber<T>): void {
    this.subscribers.set(type, [...(this.subscribers.get(type) ?? []), fn as unknown as Subscriber<PanelEventType>])
  }

  /**
   * Runs the subscribers in order: up to its first `await`, each runs before
   * emit returns; what an async one does after that is not waited for.
   */
  emit<T extends PanelEventType>(e: PanelEventOf<T>): void {
    for (const fn of this.subscribers.get(e.type) ?? []) {
      const failed = (err: unknown) => this.log(e.panelId, `after ${e.type}: ${(err as Error).message}`)
      try {
        const done = fn(e)
        if (done instanceof Promise) done.catch(failed)
      } catch (err) {
        failed(err)
      }
    }
  }
}
