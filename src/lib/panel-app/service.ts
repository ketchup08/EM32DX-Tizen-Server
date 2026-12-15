import { rmSync } from 'node:fs'
import type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo, UrlPicture } from '../api-schemas.js'
import type { CertificateStore } from '../certificates/store.js'
import { type Clock, systemClock } from '../clock.js'
import type { Db } from '../db.js'
import { type MdcClient, type MdcClientOptions, MdcError, wakePanel } from '../mdc/index.js'
import type { Panel } from '../panels/registry.js'
import type { Rotation, SettableRotation } from '../rotation.js'
import type { Settings } from '../settings.js'
import { toIso } from '../time.js'
import { BatteryLog } from './battery-log.js'
import { AppConversation, rotationOf } from './conversation.js'
import { NoSuchEntry, PanelAppError } from './errors.js'
import { AppPackages, CODE_VERSION, WIDGET } from './packages.js'
import { PanelDevice } from './panel-device.js'
import { KEEP_LOG, PanelLog } from './panel-log.js'
import { PanelScreen } from './panel-screen.js'
import { panelDir } from './paths.js'
import { DEFAULT_IMAGE_TITLE, type NewPicture, PictureLibrary } from './picture-library.js'
import { PicturePruner } from './picture-pruner.js'
import type { Presentation } from './presentation.js'
import type { NextAnswer } from './protocol/answer.js'
import type { Hello } from './protocol/hello.js'
import type { Report } from './protocol/report.js'
import type { Target } from './render/index.js'
import { RenderCache, renderName } from './render-cache.js'
import { MAX_AHEAD_MS, type Scheduler, type SchedulerEntry } from './scheduler.js'
import { type EntryChange, type SchedulerChange, SchedulerEditor } from './scheduler-editor.js'
import { type AppRuntime, PanelStateStore } from './state-store.js'
import { PanelStatus } from './status.js'
import { type Timings, type TimingsChange, withTimings } from './timings.js'
import { UrlPictureFetcher } from './url-pictures.js'
import { WakeOnLan } from './wake-on-lan.js'

/*
 * The panel's own app (Samsung "Custom" content source), ported from Frame
 * (server/src/frame_server/panel_app.py), one per registered panel.
 *
 * PanelApps wires the parts and is, for now, the one door the routes and
 * the supervisor use (proposal 01):
 * - AppPackages (packages.ts): the signed package per panel and its URLs;
 * - AppConversation (conversation.ts): the app's questions and reports;
 * - PanelStatus (status.ts): the panel's app as the API shows it;
 * - SchedulerEditor (scheduler-editor.ts): the configured scheduler;
 * - PictureLibrary, RenderCache, PicturePruner: the pictures and their rendered copies;
 * - UrlPictureFetcher (url-pictures.ts): the url entries' downloads;
 * - PanelStateStore (state-store.ts): the app's state and runtime;
 * - PanelDevice, WakeOnLan: MDC and magic packets;
 * - PanelLog (panel-log.ts): the app's reports.
 */

export { CODE_VERSION, DEFAULT_IMAGE_TITLE, KEEP_LOG, MAX_AHEAD_MS, MdcError, NoSuchEntry, PanelAppError, renderName, rotationOf, WIDGET }
export type { AppRuntime, EntryChange, NewPicture, SchedulerChange }
export type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo, UrlPicture } from '../api-schemas.js'

export interface PanelAppsOptions {
  /** For tests: MDC timeouts and pacing. */
  mdc?: MdcClientOptions
  /** For tests: how a magic packet goes out. */
  wake?: (mac: string, host: string) => Promise<void>
  /** For tests: timings other than TIMINGS (the wake bursts' pacing, MDC retries, ...). */
  timings?: TimingsChange
  /** For tests: the time and timers (default: the system's). */
  clock?: Clock
  /** For tests: how a url entry's picture is downloaded. */
  download?: (url: string, signal: AbortSignal) => Promise<Uint8Array>
  log?: (panelId: string, message: string) => void
}

export class PanelApps {
  private readonly log: (panelId: string, message: string) => void
  /** What each panel does and its battery readings, for the battery estimate. */
  readonly battery: BatteryLog
  readonly timings: Timings
  /** Where the time and the timers come from. */
  readonly clock: Clock
  readonly packages: AppPackages
  readonly panelLog: PanelLog
  readonly states: PanelStateStore
  readonly pictures: PictureLibrary
  readonly renders: RenderCache
  readonly schedulers: SchedulerEditor
  readonly urls: UrlPictureFetcher
  readonly pruner: PicturePruner
  readonly screen: PanelScreen
  readonly wol: WakeOnLan
  readonly device: PanelDevice
  readonly conversation: AppConversation
  readonly statuses: PanelStatus

  constructor(
    db: Db,
    private readonly dataDir: string,
    private readonly settings: Settings,
    private readonly certs: CertificateStore,
    options: PanelAppsOptions = {},
  ) {
    const log = (this.log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`)))
    const clock = (this.clock = options.clock ?? systemClock)
    const timings = (this.timings = withTimings(options.timings))
    this.battery = new BatteryLog(db)
    this.packages = new AppPackages(db, dataDir, settings, certs, clock, log)
    this.panelLog = new PanelLog(db, clock)
    this.states = new PanelStateStore(db, timings.wake)
    this.pictures = new PictureLibrary(db, dataDir, clock, log)
    this.renders = new RenderCache(dataDir, this.pictures)
    this.schedulers = new SchedulerEditor(db, this.pictures)
    this.urls = new UrlPictureFetcher(db, this.pictures, this.panelLog, clock, timings.fetch, log, {
      download: options.download,
      stored: (panelId) => this.pruner.prune(panelId),
    })
    this.pruner = new PicturePruner(db, this.schedulers, this.states, this.urls, this.pictures, this.renders)
    this.screen = new PanelScreen(this.pictures, this.urls, timings.sleep)
    this.wol = new WakeOnLan(
      options.wake ?? wakePanel,
      {
        downIn: (panelId) => this.states.downIn(panelId, clock.now()),
        contacts: (panelId) => this.states.runtime(panelId).contacts,
        seenAt: (panelId) => {
          const seen = this.states.get(panelId).seenAt
          return seen === null ? null : Date.parse(seen)
        },
      },
      clock,
      timings.wake,
      log,
    )
    this.device = new PanelDevice(db, this.packages, this.wol, clock, timings, log, options.mdc)
    const parts = { db, packages: this.packages, states: this.states, schedulers: this.schedulers, screen: this.screen, urls: this.urls, battery: this.battery, clock }
    this.conversation = new AppConversation({ ...parts, device: this.device, panelLog: this.panelLog, pruner: this.pruner, timings, log })
    this.statuses = new PanelStatus({ ...parts, pictures: this.pictures })
  }

  // -- the package (AppPackages) --------------------------------------------

  serverUrl(panelId: string): string {
    return this.packages.serverUrl(panelId)
  }

  appUrl(panelId: string): string {
    return this.packages.appUrl(panelId)
  }

  panelDir(panelId: string): string {
    return panelDir(this.dataDir, panelId)
  }

  packagePath(panelId: string): string {
    return this.packages.path(panelId)
  }

  appCode(): string {
    return this.packages.appCode()
  }

  packageInfo(panelId: string): PackageInfo | null {
    return this.packages.info(panelId)
  }

  ensurePackage(panel: Panel): PackageInfo | null {
    return this.packages.ensure(panel)
  }

  rebuildPackage(panel: Panel): PackageInfo | null {
    return this.packages.rebuild(panel)
  }

  ssspConfig(panelId: string): string | null {
    return this.packages.ssspConfig(panelId)
  }

  // -- state (PanelStateStore, PanelStatus) ---------------------------------

  state(panelId: string): AppState {
    return this.states.get(panelId)
  }

  runtime(panelId: string): AppRuntime {
    return this.states.runtime(panelId)
  }

  downIn(panelId: string, now = this.clock.now()): number {
    return this.states.downIn(panelId, now)
  }

  updateState(panelId: string, change: (state: AppState) => void): AppState {
    return this.states.update(panelId, change)
  }

  pending(panelId: string): boolean {
    return this.statuses.pending(panelId)
  }

  status(panel: Panel, now = this.clock.now()): AppStatus {
    return this.statuses.of(panel, now)
  }

  // -- the app's questions and reports (AppConversation) --------------------

  answer(panel: Panel, hello: Hello, now = this.clock.now()): NextAnswer {
    return this.conversation.answer(panel, hello, now)
  }

  report(panelId: string, report: Report, now = this.clock.now()): void {
    this.conversation.report(panelId, report, now)
  }

  fetchDue(panelId: string, options: { now?: number; fresh?: boolean } = {}): Promise<void> {
    return this.conversation.fetchDue(panelId, options)
  }

  events(panelId: string, limit = 50): LogEntry[] {
    return this.panelLog.latest(panelId, limit)
  }

  // -- the scheduler (SchedulerEditor; the pictures left unused are pruned) --

  scheduler(panelId: string): Scheduler {
    return this.schedulers.get(panelId)
  }

  /** Saves the whole scheduler (SchedulerEditor.replace); the panel takes it at its next question (asleep with the Wi-Fi off, at its next alarm). */
  setScheduler(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = this.clock.now()): Scheduler {
    const scheduler = this.schedulers.replace(panelId, input, pictures, at)
    this.pruner.prune(panelId)
    return scheduler
  }

  addEntry(panelId: string, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const entry = this.schedulers.add(panelId, input, pictures, at)
    this.pruner.prune(panelId)
    return entry
  }

  updateEntry(panelId: string, entryId: number, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    const entry = this.schedulers.update(panelId, entryId, input, pictures, at)
    this.pruner.prune(panelId)
    return entry
  }

  removeEntry(panelId: string, entryId: number): void {
    this.schedulers.remove(panelId, entryId)
    this.pruner.prune(panelId)
  }

  // -- pictures (PictureLibrary, RenderCache, UrlPictureFetcher) ------------

  schedulerImages(panelId: string): ImageInfo[] {
    return this.pictures.list(panelId)
  }

  urlPictures(panelId: string): UrlPicture[] {
    return this.urls.list(panelId)
  }

  downloading(panelId: string): boolean {
    return this.urls.downloading(panelId)
  }

  pictureFile(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    return this.pictures.file(panelId, fileName)
  }

  moveLegacyPictures(): void {
    this.pictures.moveLegacy()
  }

  rendered(panelId: string, name: string, options: { target?: Target } = {}): Promise<Buffer | null> {
    return this.renders.rendered(panelId, name, options)
  }

  /** A preview of a picture as the panel would show it on its screen (RenderCache.preview). */
  preview(panel: Panel, picture: string | Uint8Array, presentation: Presentation, width: number): Promise<Buffer | null> {
    return this.renders.preview(panel.id, this.screen.size(panel, this.states.get(panel.id)), picture, presentation, width)
  }

  // -- waking (WakeOnLan) ---------------------------------------------------

  /**
   * A new picture (or scheduler) reaches a panel in Wi-Fi sleep at once: it
   * is woken (Wake-on-LAN) and its app asks. In deep sleep it is out of
   * reach and takes the change at its next alarm. The magic packets go on in
   * the background (`timings.wake.everyMs`) until the app asks, `timings.wake.burstMs` at most.
   * A panel told to sleep moments ago is still going down: the packets wait
   * until it is (downIn), as packets that came seconds after it went down
   * woke it too soon for the app to notice, and it never asked again (Frame,
   * 2026-11-01). Whether the packets went out or wait for it. `extra`: a wake
   * the scheduler did not set, counted for the battery estimate (not an alarm
   * the panel missed).
   */
  async wakeForChange(panel: Panel, what: string, { extra = true } = {}): Promise<boolean> {
    const state = this.states.get(panel.id)
    if (!panel.mac || !state.asleep || !state.standby) return false
    // It asked meanwhile, and took the change then (or the change is undone).
    const sent = await this.wol.wake(panel, panel.mac, what, () => {
      if (this.statuses.pending(panel.id)) void this.wakeForChange(panel, what, { extra })
    })
    if (sent && extra) this.battery.sent(panel.id, this.clock.now())
    return sent
  }

  wakeNow(panel: Panel): Promise<void> {
    return this.wol.wakeNow(panel)
  }

  waking(panelId: string): boolean {
    return this.wol.waking(panelId)
  }

  // -- getting the app onto the panel (PanelDevice) -------------------------

  /**
   * Initializes the panel: points its launcher at this panel's app and selects
   * the Custom source, so it downloads and installs the package (when the
   * version differs) and starts the app at once. Wakes it when it does not
   * answer and its MAC is known (`waking`), and reads the MAC for the next time.
   */
  async install(panel: Panel, { waking = true } = {}): Promise<AppStatus> {
    this.settings.requirePublicUrl()
    if (!this.certs.present()) throw new PanelAppError('no signing certificates yet: upload them on the Certificates page first')
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
    if (!this.packages.ensure(panel)) throw new PanelAppError('the app package could not be built')
    await this.device.session(
      panel,
      async (mdc) => {
        try {
          const mac = await mdc.macAddress()
          if (mac !== panel.mac) this.device.storeMac(panel.id, mac)
        } catch (err) {
          this.log(panel.id, `reading the MAC failed: ${(err as Error).message}`)
        }
        try {
          this.device.storeRotation(panel.id, await mdc.rotation())
        } catch (err) {
          this.log(panel.id, `reading the screen rotation failed: ${(err as Error).message}`)
        }
        await this.device.startApp(mdc, panel.id)
      },
      { waking },
    )
    const runtime = this.states.runtime(panel.id)
    runtime.unanswered++
    runtime.kickedAt = this.clock.now() // a start: the launcher's question right after it needs none
    this.states.update(panel.id, (s) => {
      s.asleep = false
      s.installedAt = toIso(this.clock.now())
    })
    this.panelLog.add(panel.id, 'install', JSON.stringify({ url: this.packages.appUrl(panel.id) }))
    this.log(panel.id, `launcher pointed at ${this.packages.appUrl(panel.id)} and the app started`)
    return this.statuses.of(panel)
  }

  startApp(mdc: MdcClient, panelId: string): Promise<void> {
    return this.device.startApp(mdc, panelId)
  }

  readRotation(panel: Panel): Promise<Rotation> {
    return this.device.readRotation(panel)
  }

  setRotation(panel: Panel, rotation: SettableRotation): Promise<Rotation> {
    return this.device.setRotation(panel, rotation)
  }

  session<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, options: { waking?: boolean } = {}): Promise<T> {
    return this.device.session(panel, work, options)
  }

  /** Forgets everything on disk for a removed panel (its rows go with the panel). */
  removeFiles(panelId: string): void {
    rmSync(panelDir(this.dataDir, panelId), { recursive: true, force: true })
  }
}
