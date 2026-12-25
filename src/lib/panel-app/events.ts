/*
 * What happened in the panel app, announced by the service it happened in;
 * what follows is wired in one place (panelApp() in src/lib/context.ts). A
 * producer does not know its consumers: the scheduler editor does not know
 * that a change wakes the panel.
 */

import type { Mode } from './battery/model.js'
import type { PanelActivityState } from './lifecycle/activity.js'

export type PanelEvent =
  /** What the panel is doing right now changed (a wake, a download, a picture shown, an install, sleep). */
  | { type: 'activityChanged'; panelId: string; activity: PanelActivityState }
  /** The configured scheduler was edited (`what`: for the log, e.g. "a new scheduler entry"). */
  | { type: 'schedulerChanged'; panelId: string; what: string }
  /** A playlist was edited (`what`: for the log, e.g. "a new playlist entry"): of no panel, as all share them. */
  | { type: 'playlistChanged'; what: string }
  /** The panel was moved by hand within a playlist (`what`: for the log); the rotation itself takes silently. */
  | { type: 'playlistStepped'; panelId: string; what: string }
  /** The now entry gave way to the next image entry: gone from the configured scheduler too. */
  | { type: 'nowEntryExpired'; panelId: string }
  /** A url entry's picture was downloaded and stored as the url's (the one before is no longer the url's). */
  | { type: 'urlPictureStored'; panelId: string; url: string; fileId: string }
  /** The panel is `mode` since `at`: awake (it asked), or asleep in the network or with the Wi-Fi off. */
  | { type: 'panelModeChanged'; panelId: string; at: number; mode: Mode; onBattery: boolean }
  /** The app read the battery's level (on the charger: `onBattery` false). */
  | { type: 'levelRead'; panelId: string; at: number; level: number; onBattery: boolean }
  /** The app drew a picture. */
  | { type: 'pictureDrawn'; panelId: string; fileId: string }
  /** Magic packets went out for a changed scheduler (not for an alarm). */
  | { type: 'wokenForChange'; panelId: string; at: number }

export type PanelEventType = PanelEvent['type']
export type PanelEventOf<T extends PanelEventType> = Extract<PanelEvent, { type: T }>

type Subscriber<T extends PanelEventType> = (e: PanelEventOf<T>) => void | Promise<void>

export class PanelEvents {
  private readonly subscribers = new Map<PanelEventType, Subscriber<PanelEventType>[]>()
  private readonly anySubscribers: ((e: PanelEvent) => void | Promise<void>)[] = []

  /** A subscriber's error, sync or async, goes here and does not stop the others. */
  constructor(private readonly log: (panelId: string, message: string) => void = () => {}) {}

  /** `fn` runs on every `type` event, after those subscribed before it. */
  on<T extends PanelEventType>(type: T, fn: Subscriber<T>): void {
    this.subscribers.set(type, [...(this.subscribers.get(type) ?? []), fn as unknown as Subscriber<PanelEventType>])
  }

  /** `fn` runs on every event, whatever its type, after the type's own subscribers. */
  onAny(fn: (e: PanelEvent) => void | Promise<void>): void {
    this.anySubscribers.push(fn)
  }

  /**
   * Runs the subscribers in order: up to its first `await`, each runs before
   * emit returns; what an async one does after that is not waited for.
   */
  emit<T extends PanelEventType>(e: PanelEventOf<T>): void {
    const run = (fn: (e: PanelEvent) => void | Promise<void>) => {
      const failed = (err: unknown) => this.log('panelId' in e ? e.panelId : 'playlists', `after ${e.type}: ${(err as Error).message}`)
      try {
        const done = fn(e)
        if (done instanceof Promise) done.catch(failed)
      } catch (err) {
        failed(err)
      }
    }
    for (const fn of this.subscribers.get(e.type) ?? []) run(fn)
    for (const fn of this.anySubscribers) run(fn)
  }
}
