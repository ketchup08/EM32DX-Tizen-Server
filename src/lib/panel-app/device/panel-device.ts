import type { Clock } from '../../clock.js'
import { CONTENT_SOURCE_CUSTOM, MdcClient, type MdcClientOptions, MdcConnectionError, MdcError } from '../../mdc/index.js'
import type { Panel, PanelRegistry } from '../../panels/registry.js'
import type { Rotation, SettableRotation } from '../../rotation.js'
import { Serial } from '../../serial.js'
import { NotReady } from '../errors.js'
import type { AppPackages } from '../package/packages.js'
import type { Timings } from '../timings.js'
import type { WakeOnLan } from './wake-on-lan.js'

/*
 * The panel over MDC: one session at a time per panel (it takes one at a
 * time and holds a dead one up to a minute), woken when it does not answer,
 * starting the app, and the screen's rotation.
 */

/** How an MDC errand ended, as a value: what the supervisor decides on. */
export type MdcOutcome<T> =
  | { ok: true; value: T }
  /** unreachable: no connection (asleep, off the network, busy); refused: the panel said no (PIN, NAK); not-ready: no PIN, certificates or package yet. */
  | { ok: false; reason: 'unreachable' | 'refused' | 'not-ready'; message: string }

/** Runs `run`, its MDC failures (and a panel not ready for it) as an outcome; anything else still throws. */
export async function tryMdc<T>(run: () => Promise<T>): Promise<MdcOutcome<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (err) {
    if (err instanceof MdcConnectionError) return { ok: false, reason: 'unreachable', message: err.message }
    if (err instanceof MdcError) return { ok: false, reason: 'refused', message: err.message }
    if (err instanceof NotReady) return { ok: false, reason: 'not-ready', message: err.message }
    throw err
  }
}

export class PanelDevice {
  /** The MDC sessions, one at a time per panel. */
  private readonly sessions = new Serial<string>()

  constructor(
    private readonly panels: PanelRegistry,
    private readonly packages: AppPackages,
    private readonly wol: WakeOnLan,
    private readonly clock: Clock,
    private readonly timings: Timings,
    private readonly log: (panelId: string, message: string) => void,
    private readonly mdcOptions: MdcClientOptions | undefined,
  ) {}

  /**
   * An MDC session with the panel, never at the same time as another one with
   * it. `waking`: when it does not answer and its MAC is known, magic packets
   * go out and the session is tried again every few seconds,
   * `timings.mdc.wakeWindowMs` at most (Frame's waking_session); else one attempt.
   */
  session<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, { waking = true } = {}): Promise<T> {
    return this.sessions.run(panel.id, () => this.open(panel, work, waking))
  }

  /** session(), its MDC failures as an outcome (tryMdc). */
  trySession<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, options: { waking?: boolean } = {}): Promise<MdcOutcome<T>> {
    return tryMdc(() => this.session(panel, work, options))
  }

  /** MDC needs the panel's PIN. */
  requirePin(panel: Panel): asserts panel is Panel & { pin: string } {
    if (!panel.pin) throw new NotReady("set the panel's MDC PIN first")
  }

  /** The content source selected (two hex digits), 'unknown' when it cannot be read; a lost connection still throws. */
  async contentSource(mdc: MdcClient): Promise<string> {
    try {
      return (await mdc.contentSource()).toString(16).padStart(2, '0')
    } catch (err) {
      if (err instanceof MdcConnectionError) throw err
      return 'unknown'
    }
  }

  /** Deep sleep: network standby off, then power off. It boots afresh at its next alarm or the button. */
  async putToSleep(mdc: MdcClient): Promise<void> {
    await mdc.setNetworkStandby(false)
    await mdc.setPower(false)
  }

  /**
   * Starts the app in a session: the launcher pointed at the panel's app and
   * the Custom source selected. It installs the package when its version
   * differs, and starts it.
   */
  async startApp(mdc: MdcClient, panelId: string): Promise<void> {
    await mdc.setCustomAppUrl(this.packages.appUrl(panelId))
    await mdc.setContentSource(CONTENT_SOURCE_CUSTOM)
  }

  /** Reads the screen's rotation over MDC and keeps it. */
  async readRotation(panel: Panel): Promise<Rotation> {
    const rotation = await this.session(panel, (mdc) => mdc.rotation())
    this.storeRotation(panel.id, rotation)
    return rotation
  }

  /**
   * Turns the screen's content over MDC. The app's page turns with it, and
   * pictures are laid out for the new shape: the panel draws its picture
   * again when it next asks.
   */
  async setRotation(panel: Panel, rotation: SettableRotation): Promise<Rotation> {
    const read = await this.session(panel, async (mdc) => {
      await mdc.setRotation(rotation)
      return mdc.rotation()
    })
    this.storeRotation(panel.id, read)
    this.log(panel.id, `screen rotation set to ${read}°`)
    return read
  }

  /** Keeps the screen's rotation as read over MDC or by the app. */
  storeRotation(panelId: string, rotation: Rotation): void {
    this.panels.setRotation(panelId, rotation)
  }

  /** Keeps the panel's MAC as read over MDC: Wake-on-LAN needs it. */
  storeMac(panelId: string, mac: string): void {
    this.panels.setMac(panelId, mac)
  }

  private async open<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, waking: boolean): Promise<T> {
    this.requirePin(panel)
    const mdc = new MdcClient(panel.host, panel.pin, this.mdcOptions)
    const retryMs = this.timings.mdc.retryMs
    try {
      await mdc.connect({ attempts: waking ? 2 : 1, retryDelayMs: retryMs })
    } catch (err) {
      if (!(err instanceof MdcConnectionError) || !waking || !panel.mac) throw err
      await this.connectWaking(panel, panel.mac, mdc, retryMs)
    }
    try {
      return await work(mdc)
    } finally {
      await mdc.close()
    }
  }

  /** Magic packets (`timings.wake.everyMs`) while the session is tried again every `retryMs`, until it opens. */
  private async connectWaking(panel: Panel, mac: string, mdc: MdcClient, retryMs: number): Promise<void> {
    this.log(panel.id, 'the panel does not answer MDC: Wake-on-LAN until it does')
    const { wakeWindowMs } = this.timings.mdc
    const burst = this.wol.burst(panel, mac, { what: 'an MDC session', until: () => false, forMs: wakeWindowMs })
    const deadline = this.clock.now() + wakeWindowMs
    try {
      for (;;) {
        await this.clock.sleep(retryMs)
        try {
          await mdc.connect()
          return
        } catch (err) {
          if (!(err instanceof MdcConnectionError) || this.clock.now() >= deadline) throw err
        }
      }
    } finally {
      burst.cancel()
    }
  }
}
