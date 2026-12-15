import { eq } from 'drizzle-orm'
import type { Clock } from '../clock.js'
import type { Db } from '../db.js'
import { CONTENT_SOURCE_CUSTOM, MdcClient, type MdcClientOptions, MdcConnectionError } from '../mdc/index.js'
import type { Panel } from '../panels/registry.js'
import type { Rotation, SettableRotation } from '../rotation.js'
import { panels } from '../schema.js'
import { PanelAppError } from './errors.js'
import type { AppPackages } from './packages.js'
import type { Timings } from './timings.js'
import type { WakeOnLan } from './wake-on-lan.js'

/*
 * The panel over MDC: one session at a time per panel (it takes one at a
 * time and holds a dead one up to a minute), woken when it does not answer,
 * starting the app, and the screen's rotation.
 */

export class PanelDevice {
  /** The MDC session going on, per panel. */
  private readonly sessions = new Map<string, Promise<unknown>>()

  constructor(
    private readonly db: Db,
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
  async session<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, { waking = true } = {}): Promise<T> {
    const before = this.sessions.get(panel.id) ?? Promise.resolve()
    const run = before.then(() => this.open(panel, work, waking))
    const done = run.catch(() => {})
    this.sessions.set(panel.id, done)
    try {
      return await run
    } finally {
      if (this.sessions.get(panel.id) === done) this.sessions.delete(panel.id)
    }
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
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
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
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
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
    this.db.update(panels).set({ rotation }).where(eq(panels.id, panelId)).run()
  }

  /** Keeps the panel's MAC as read over MDC: Wake-on-LAN needs it. */
  storeMac(panelId: string, mac: string): void {
    this.db.update(panels).set({ mac }).where(eq(panels.id, panelId)).run()
  }

  private async open<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, waking: boolean): Promise<T> {
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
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
    const send = () => this.wol.packet(mac, panel.host).catch((err: Error) => this.log(panel.id, `Wake-on-LAN failed: ${err.message}`))
    void send()
    const stopBurst = this.clock.setInterval(send, this.timings.wake.everyMs)
    const deadline = this.clock.now() + this.timings.mdc.wakeWindowMs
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
      stopBurst()
    }
  }
}
