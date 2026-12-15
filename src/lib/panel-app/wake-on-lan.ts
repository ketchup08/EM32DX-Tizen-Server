import type { Cancel, Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import type { BatteryLog } from './battery-log.js'
import { PanelAppError } from './errors.js'
import type { Timings } from './timings.js'

/*
 * Waking a panel in Wi-Fi standby with magic packets: a burst every
 * `wake.everyMs` until its app asks, `wake.burstMs` at most, one wake per panel
 * at a time. A panel told to sleep moments ago is still going down: the
 * packets wait until it is, as packets that came seconds after it went down
 * woke it too soon for the app to notice, and it never asked again (Frame,
 * 2026-11-01).
 */

/** A wake under way: waiting until the panel is down (a timeout), or sending magic packets (an interval). */
interface WakeTimer {
  kind: 'waiting' | 'sending'
  cancel: Cancel
}

/** What the wakes need to know of the panel's app. */
export interface WakeWatch {
  /** Milliseconds until a panel going down is down for sure; 0 when it is not going down. */
  downIn(panelId: string): number
  /** The app's questions so far: one after a wake was put off makes it unneeded. */
  contacts(panelId: string): number
  /** When the app last asked (ms), null never; throws for a panel that is gone. */
  seenAt(panelId: string): number | null
  /** Whether the panel sleeps in Wi-Fi standby, where magic packets reach it. */
  inStandby(panelId: string): boolean
  /** Whether the panel has yet to take a change (PanelStatus.pending). */
  pending(panelId: string): boolean
}

export class WakeOnLan {
  /** The wake going on per panel: waiting for the panel to be down, or sending magic packets. */
  private readonly timers = new Map<string, WakeTimer>()

  constructor(
    private readonly sendPacket: (mac: string, host: string) => Promise<void>,
    private readonly watch: WakeWatch,
    private readonly clock: Clock,
    private readonly timings: Timings['wake'],
    private readonly log: (panelId: string, message: string) => void,
    private readonly battery: BatteryLog,
  ) {}

  /** One magic packet to the panel. */
  packet(mac: string, host: string): Promise<void> {
    return this.sendPacket(mac, host)
  }

  /**
   * Magic packets until the app asks, or `again` once a panel that is going
   * down is down (unless it asked meanwhile). Whether the packets went out or
   * wait for it.
   */
  async wake(panel: Panel, mac: string, what: string, again: () => void): Promise<boolean> {
    const down = this.watch.downIn(panel.id)
    if (down > 0) {
      const contacts = this.watch.contacts(panel.id)
      const waiting: WakeTimer = {
        kind: 'waiting',
        cancel: this.clock.setTimeout(() => {
          this.end(panel.id, waiting)
          if (this.watch.contacts(panel.id) === contacts) again()
        }, down),
      }
      this.start(panel.id, waiting)
      this.log(panel.id, `waking it for ${what} once it is down, in ${Math.ceil(down / 1000)} s`)
      return true
    }
    try {
      await this.sendPacket(mac, panel.host)
    } catch (err) {
      this.log(panel.id, `Wake-on-LAN failed: ${(err as Error).message}`)
      return false
    }
    this.log(panel.id, `woken for ${what}`)
    const { everyMs, burstMs: forMs } = this.timings
    const since = this.clock.now()
    const sending: WakeTimer = { kind: 'sending', cancel: () => {} }
    sending.cancel = this.clock.setInterval(() => {
      let asked: boolean
      try {
        const seen = this.watch.seenAt(panel.id)
        asked = seen !== null && seen >= since - 1_000
      } catch {
        this.end(panel.id, sending) // the panel is gone
        return
      }
      if (asked || this.clock.now() - since >= forMs) {
        this.end(panel.id, sending)
        if (!asked) this.log(panel.id, `no answer to ${Math.round(forMs / 1000)} s of magic packets`)
        return
      }
      this.sendPacket(mac, panel.host).catch(() => {})
    }, everyMs)
    this.start(panel.id, sending)
    return true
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
    const sent = await this.wake(panel, panel.mac, what, () => {
      if (this.watch.pending(panel.id)) void this.wakeForChange(panel, what, { extra })
    })
    if (sent && extra) this.battery.sent(panel.id, this.clock.now())
    return sent
  }

  /**
   * Wakes the panel on request (the web UI's Wake button), whatever the server
   * thinks its state is: magic packets until the app asks. Only a panel with
   * network standby on hears them; one in deep sleep (Wi-Fi off) does not.
   */
  async wakeNow(panel: Panel): Promise<void> {
    if (!panel.mac) throw new PanelAppError('the MAC is not known yet: install the app once, so it is read over MDC')
    const again = (): void => void this.wakeNow(panel).catch(() => {})
    if (!(await this.wake(panel, panel.mac, 'a wake from the web UI', again))) throw new PanelAppError('Wake-on-LAN failed: see the reports')
  }

  /** Whether a wake is under way: magic packets going out, or waiting for the panel to be down first. */
  waking(panelId: string): boolean {
    return this.timers.has(panelId)
  }

  /** The panel's wake is now `timer`: the one before it (waiting or sending) stops. */
  private start(panelId: string, timer: WakeTimer): void {
    this.timers.get(panelId)?.cancel()
    this.timers.set(panelId, timer)
  }

  /** `timer` is over: stopped, and forgotten unless another wake took its place. */
  private end(panelId: string, timer: WakeTimer): void {
    timer.cancel()
    if (this.timers.get(panelId) === timer) this.timers.delete(panelId)
  }
}
