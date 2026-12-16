import type { Cancel, Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import type { PanelEvents } from './events.js'
import { PanelAppError } from './errors.js'
import type { Timings } from './timings.js'

/*
 * Waking a panel in Wi-Fi standby with magic packets. One primitive, burst():
 * a packet every `wake.everyMs` until the caller's condition holds or the
 * burst's time is up, one burst per panel at a time (a new one replaces the
 * one going on). A panel told to sleep moments ago is still going down: the
 * packets wait until it is, as packets that came seconds after it went down
 * woke it too soon for the app to notice, and it never asked again (Frame,
 * 2026-11-01).
 *
 * Who is woken when is decided here too, from what WakeWatch tells:
 * wakeForChange (a change for a panel in standby), wakeNow (the web UI's
 * button); PanelDevice bursts while it retries an MDC session.
 */

/** What the wakes need to know of the panel's app. */
export interface WakeWatch {
  /** Milliseconds until a panel going down is down for sure; 0 when it is not going down. */
  msUntilSurelyDown(panelId: string): number
  /** The app's questions so far: one after a wake was put off makes it unneeded. */
  questionsAnswered(panelId: string): number
  /** When the app last asked (ms), null never; throws for a panel that is gone. */
  seenAt(panelId: string): number | null
  /** Whether the panel sleeps in Wi-Fi standby, where magic packets reach it. */
  inStandby(panelId: string): boolean
  /** Whether the panel has yet to take a change (PanelStatus.schedulerPending). */
  schedulerPending(panelId: string): boolean
}

export interface BurstOptions {
  /** What the packets are for, for the log. */
  what: string
  /** Stops the burst once true; `since`: when the sending started (ms). Checked before every packet but the first; throwing stops it too (the panel is gone). */
  until: (since: number) => boolean
  /** Waits this long before the first packet (the panel is still going down). */
  delayMs?: number
  /** After the wait: whether the packets are still wanted (no: the burst ends without one). */
  stillWanted?: () => boolean
  /** Gives up after this long of sending; default `wake.burstMs`. */
  forMs?: number
}

export interface Burst {
  /** Whether it went out: true once waiting or once the first packet was sent, false when that packet failed. */
  readonly started: Promise<boolean>
  /** Stops it, whether it waits or sends. */
  cancel(): void
}

export class WakeOnLan {
  /** The burst going on per panel: its cancel. */
  private readonly bursts = new Map<string, Cancel>()

  constructor(
    private readonly sendPacket: (mac: string, host: string) => Promise<void>,
    private readonly watch: WakeWatch,
    private readonly clock: Clock,
    private readonly timings: Timings['wake'],
    private readonly log: (panelId: string, message: string) => void,
    private readonly events: PanelEvents,
  ) {}

  /** Magic packets to the panel at `mac`, replacing a burst going on for it. */
  burst(panel: Panel, mac: string, { what, until, delayMs = 0, stillWanted = () => true, forMs = this.timings.burstMs }: BurstOptions): Burst {
    let stop: Cancel = () => {}
    const cancel: Cancel = () => {
      stop()
      if (this.bursts.get(panel.id) === cancel) this.bursts.delete(panel.id)
    }
    this.bursts.get(panel.id)?.()
    this.bursts.set(panel.id, cancel)
    const going = () => this.bursts.get(panel.id) === cancel

    const send = async (): Promise<boolean> => {
      try {
        await this.sendPacket(mac, panel.host)
      } catch (err) {
        this.log(panel.id, `Wake-on-LAN failed: ${(err as Error).message}`)
        cancel()
        return false
      }
      if (!going()) return true // cancelled while the first packet went out
      this.log(panel.id, `woken for ${what}`)
      const since = this.clock.now()
      stop = this.clock.setInterval(() => {
        let done: boolean
        try {
          done = until(since)
        } catch {
          done = true
        }
        if (done || this.clock.now() - since >= forMs) {
          if (!done) this.log(panel.id, `no answer to ${Math.round(forMs / 1000)} s of magic packets`)
          cancel()
          return
        }
        this.sendPacket(mac, panel.host).catch(() => {})
      }, this.timings.everyMs)
      return true
    }

    if (delayMs <= 0) return { started: send(), cancel }
    this.log(panel.id, `waking it for ${what} once it is down, in ${Math.ceil(delayMs / 1000)} s`)
    stop = this.clock.setTimeout(() => {
      if (stillWanted()) void send()
      else cancel()
    }, delayMs)
    return { started: Promise.resolve(true), cancel }
  }

  /**
   * A new picture (or scheduler) reaches a panel in Wi-Fi sleep at once: it
   * is woken and its app asks. In deep sleep it is out of reach and takes the
   * change at its next alarm. A panel going down gets its packets once it is
   * down, unless it asked meanwhile (and took the change then, or the change
   * is undone). Whether the packets went out or wait for it. `extra`: a wake
   * the scheduler did not set, counted for the battery estimate (not an alarm
   * the panel missed).
   */
  async wakeForChange(panel: Panel, what: string, { extra = true } = {}): Promise<boolean> {
    if (!panel.mac || !this.watch.inStandby(panel.id)) return false
    const questionsAnswered = this.watch.questionsAnswered(panel.id)
    const sent = await this.burst(panel, panel.mac, {
      what,
      until: (since) => this.askedSince(panel.id, since),
      delayMs: this.watch.msUntilSurelyDown(panel.id),
      stillWanted: () => this.watch.questionsAnswered(panel.id) === questionsAnswered && this.watch.inStandby(panel.id) && this.watch.schedulerPending(panel.id),
    }).started
    if (sent && extra) this.events.emit({ type: 'wokenForChange', panelId: panel.id, at: this.clock.now() })
    return sent
  }

  /**
   * Wakes the panel on request (the web UI's Wake button), whatever the server
   * thinks its state is: magic packets until the app asks. Only a panel with
   * network standby on hears them; one in deep sleep (Wi-Fi off) does not.
   */
  async wakeNow(panel: Panel): Promise<void> {
    if (!panel.mac) throw new PanelAppError('the MAC is not known yet: install the app once, so it is read over MDC')
    const questionsAnswered = this.watch.questionsAnswered(panel.id)
    const burst = this.burst(panel, panel.mac, {
      what: 'a wake from the web UI',
      until: (since) => this.askedSince(panel.id, since),
      delayMs: this.watch.msUntilSurelyDown(panel.id),
      stillWanted: () => this.watch.questionsAnswered(panel.id) === questionsAnswered,
    })
    if (!(await burst.started)) throw new PanelAppError('Wake-on-LAN failed: see the reports')
  }

  /** Whether a burst is under way: magic packets going out, or waiting for the panel to be down first. */
  waking(panelId: string): boolean {
    return this.bursts.has(panelId)
  }

  /** Whether the app asked since `since` (a second's leeway: it may ask as the first packet goes out); throws for a panel that is gone. */
  private askedSince(panelId: string, since: number): boolean {
    const seen = this.watch.seenAt(panelId)
    return seen !== null && seen >= since - 1_000
  }
}
