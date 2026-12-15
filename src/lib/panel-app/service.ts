import type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo, UrlPicture } from '../api-schemas.js'
import type { PanelApp } from '../context.js'
import type { MdcClient } from '../mdc/index.js'
import type { Panel } from '../panels/registry.js'
import type { Rotation, SettableRotation } from '../rotation.js'
import { panelDir, removePanelFiles } from './paths.js'
import type { NewPicture } from './picture-library.js'
import type { Presentation } from './presentation.js'
import type { NextAnswer } from './protocol/answer.js'
import type { Hello } from './protocol/hello.js'
import type { Report } from './protocol/report.js'
import type { Target } from './render/index.js'
import type { Scheduler, SchedulerEntry } from './scheduler.js'
import type { EntryChange, SchedulerChange } from './scheduler-editor.js'
import type { AppRuntime } from './state-store.js'

/*
 * Temporary (proposal 01): the old single door to the panel's app, now only
 * delegating to the services context.ts wires (PanelApp). The routes and the
 * supervisor use those services; this is left for the tests until they move
 * to them (step 7), and then goes.
 */

export class PanelApps {
  constructor(
    private readonly app: PanelApp,
    private readonly dataDir: string,
  ) {}

  get battery() {
    return this.app.battery
  }

  get timings() {
    return this.app.timings
  }

  get clock() {
    return this.app.clock
  }

  // -- the package ----------------------------------------------------------

  serverUrl(panelId: string): string {
    return this.app.packages.serverUrl(panelId)
  }

  appUrl(panelId: string): string {
    return this.app.packages.appUrl(panelId)
  }

  panelDir(panelId: string): string {
    return panelDir(this.dataDir, panelId)
  }

  packagePath(panelId: string): string {
    return this.app.packages.path(panelId)
  }

  appCode(): string {
    return this.app.packages.appCode()
  }

  packageInfo(panelId: string): PackageInfo | null {
    return this.app.packages.info(panelId)
  }

  ensurePackage(panel: Panel): PackageInfo | null {
    return this.app.packages.ensure(panel)
  }

  rebuildPackage(panel: Panel): PackageInfo | null {
    return this.app.packages.rebuild(panel)
  }

  ssspConfig(panelId: string): string | null {
    return this.app.packages.ssspConfig(panelId)
  }

  // -- state ----------------------------------------------------------------

  state(panelId: string): AppState {
    return this.app.states.get(panelId)
  }

  runtime(panelId: string): AppRuntime {
    return this.app.states.runtime(panelId)
  }

  downIn(panelId: string, now = this.clock.now()): number {
    return this.app.states.downIn(panelId, now)
  }

  updateState(panelId: string, change: (state: AppState) => void): AppState {
    return this.app.states.update(panelId, change)
  }

  pending(panelId: string): boolean {
    return this.app.status.pending(panelId)
  }

  status(panel: Panel, now = this.clock.now()): AppStatus {
    return this.app.status.of(panel, now)
  }

  // -- the app's questions and reports --------------------------------------

  answer(panel: Panel, hello: Hello, now = this.clock.now()): NextAnswer {
    return this.app.conversation.answer(panel, hello, now)
  }

  report(panelId: string, report: Report, now = this.clock.now()): void {
    this.app.conversation.report(panelId, report, now)
  }

  fetchDue(panelId: string, options: { now?: number; fresh?: boolean } = {}): Promise<void> {
    return this.app.conversation.fetchDue(panelId, options)
  }

  events(panelId: string, limit = 50): LogEntry[] {
    return this.app.panelLog.latest(panelId, limit)
  }

  // -- the scheduler --------------------------------------------------------

  scheduler(panelId: string): Scheduler {
    return this.app.schedulers.get(panelId)
  }

  setScheduler(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = this.clock.now()): Scheduler {
    return this.app.schedulers.replace(panelId, input, pictures, at)
  }

  addEntry(panelId: string, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    return this.app.schedulers.add(panelId, input, pictures, at)
  }

  updateEntry(panelId: string, entryId: number, input: EntryChange, pictures: NewPicture[] = [], at = this.clock.now()): SchedulerEntry {
    return this.app.schedulers.update(panelId, entryId, input, pictures, at)
  }

  removeEntry(panelId: string, entryId: number): void {
    this.app.schedulers.remove(panelId, entryId)
  }

  // -- pictures -------------------------------------------------------------

  schedulerImages(panelId: string): ImageInfo[] {
    return this.app.pictures.list(panelId)
  }

  urlPictures(panelId: string): UrlPicture[] {
    return this.app.urls.list(panelId)
  }

  downloading(panelId: string): boolean {
    return this.app.urls.downloading(panelId)
  }

  pictureFile(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    return this.app.pictures.file(panelId, fileName)
  }

  moveLegacyPictures(): void {
    this.app.pictures.moveLegacy()
  }

  rendered(panelId: string, name: string, options: { target?: Target } = {}): Promise<Buffer | null> {
    return this.app.renders.rendered(panelId, name, options)
  }

  preview(panel: Panel, picture: string | Uint8Array, presentation: Presentation, width: number): Promise<Buffer | null> {
    return this.app.renders.preview(panel.id, this.app.screen.size(panel, this.app.states.get(panel.id)), picture, presentation, width)
  }

  // -- waking ---------------------------------------------------------------

  wakeForChange(panel: Panel, what: string, options: { extra?: boolean } = {}): Promise<boolean> {
    return this.app.wol.wakeForChange(panel, what, options)
  }

  wakeNow(panel: Panel): Promise<void> {
    return this.app.wol.wakeNow(panel)
  }

  waking(panelId: string): boolean {
    return this.app.wol.waking(panelId)
  }

  // -- the device -----------------------------------------------------------

  install(panel: Panel, options: { waking?: boolean } = {}): Promise<AppStatus> {
    return this.app.installer.install(panel, options)
  }

  startApp(mdc: MdcClient, panelId: string): Promise<void> {
    return this.app.device.startApp(mdc, panelId)
  }

  readRotation(panel: Panel): Promise<Rotation> {
    return this.app.device.readRotation(panel)
  }

  setRotation(panel: Panel, rotation: SettableRotation): Promise<Rotation> {
    return this.app.device.setRotation(panel, rotation)
  }

  session<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, options: { waking?: boolean } = {}): Promise<T> {
    return this.app.device.session(panel, work, options)
  }

  removeFiles(panelId: string): void {
    removePanelFiles(this.dataDir, panelId)
  }
}
