import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import sharp from 'sharp'
import { join } from 'node:path'
import appJs from '../../../panel-app/app.js?raw'
import configXml from '../../../panel-app/config.xml?raw'
import indexHtml from '../../../panel-app/index.html?raw'
import welcomePortraitPng from '../../../panel-app/welcome-portrait.png?inline'
import welcomePng from '../../../panel-app/welcome.png?inline'
import type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo, Showing, UrlPicture } from '../api-schemas.js'
import type { CertificateStore } from '../certificates/store.js'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Db } from '../db.js'
import { nowIso, toIso } from '../time.js'
import { CONTENT_SOURCE_CUSTOM, MdcClient, type MdcClientOptions, MdcConnectionError, MdcError, wakePanel } from '../mdc/index.js'
import type { Rotation, SettableRotation } from '../rotation.js'
import type { Panel } from '../panels/registry.js'
import { panelLog, panelPackages, panels, panelSchedulers, panelState, schedulerEntries, schedulerImages, urlPictures } from '../schema.js'
import type { Settings } from '../settings.js'
import {
  entryColumns,
  lastOccurrence,
  MAX_AHEAD_MS,
  MAX_ENTRIES,
  nextOccurrence,
  normalizeScheduler,
  nowEntry,
  PICTURE_TYPES,
  sameScheduler,
  type Scheduler,
  type SchedulerEntry,
} from './scheduler.js'
import { BatteryLog } from './battery-log.js'
import { FILL, parsePresentationKey, type Presentation, presentationKey, presentationOf, type PresentationType } from './presentation.js'
import { LIFT_MOST, liftForLux, renderPicture, type Target } from './render/index.js'
import { nextVersion, signPackage } from './signing.js'

/*
 * The panel's own app (Samsung "Custom" content source), ported from Frame
 * (server/src/frame_server/panel_app.py), one per registered panel.
 *
 * The panel asks /p/<id>/panel/next at every start and every wake: what to
 * show, and whether to stay up or sleep until its own alarm. The server builds
 * and signs a package per panel (its config.js names the panel's URL), serves
 * it to the panel's launcher (sssp_config.xml + .wgt), and installs it by
 * pointing the launcher at it over MDC. The app's logic (app.js) is loaded
 * from the server at every start, so most changes need no new package.
 *
 * Only a minimal answer is ported: Frame's power modes, deep sleep with
 * several alarms and clock-drift correction are not.
 */

export const WIDGET = 'EM32DX'
export const CODE_VERSION = createHash('sha256').update(appJs).digest('hex').slice(0, 10)
/** On the charger the app stays awake and asks this often. */
export const POLL_S = 10
// The sleep timings below are Frame's (panel_app.py, power.py), with its reasons.
/** The next wake is too close to sleep for: ask again after this at least. */
export const RETRY_S = 15
export { MAX_AHEAD_MS }
/** JS keeps running up to ~130 s after goToSleep(), and an alarm due before the panel is really down is lost: never sleep for less. */
export const MIN_SLEEP_MS = 5 * 60_000
/** An entry due this soon is this wake's (alarms ring early, the clock runs fast): no new wake for it. */
export const CHANGE_EARLY_MS = 3 * 60_000
/** ...and in deep sleep, where the clock gains most and every wake is a cold boot (~4 min up). */
export const CHANGE_EARLY_DEEP_MS = 15 * 60_000
/**
 * Unplugged, the panel sleeps at once without the Wi-Fi and without a word
 * to the app: so on the charger the app keeps spare alarms (in deep sleep
 * just its next wake) at every half hour, at least SPARE_LEAD ahead, and
 * unplugged the next one wakes it.
 */
export const SPARE_EVERY_MS = 30 * 60_000
export const SPARE_LEAD_MS = 5 * 60_000
export const SPARE_ALARMS = 2
/**
 * The panel's clock (the one its alarms go by) gains asleep with the Wi-Fi
 * off: ~0.76 % until its "clock" reports teach the rate. Each such alarm is
 * set later by what the clock gains until then, and ALARM_LEAD early.
 */
export const CLOCK_GAIN = 0.0076
export const CLOCK_LEARN_AFTER_MS = 6 * 3_600_000
export const CLOCK_GAIN_MAX = 0.03
export const CLOCK_SET_OFF_MS = 2 * 60_000
export const ALARM_LEAD_MS = 30_000
/** A reboot for a newer package that did not happen is asked again this much later, at most this often. */
export const REBOOT_RETRY_MS = 10 * 60_000
export const REBOOT_TRIES = 3
export const KEEP_LOG = 200
/**
 * A url entry's picture is downloaded when the panel asks for it: the answer
 * waits this long for it at most (the app gives up on an answer after 15 s).
 * A slower download goes on, up to FETCH_TIMEOUT, and the panel is told to
 * ask again meanwhile rather than sleep. One that failed is tried again
 * FETCH_RETRY later at the earliest.
 */
export const FETCH_WAIT_MS = 10_000
export const FETCH_TIMEOUT_MS = 60_000
export const FETCH_RETRY_MS = 60_000
export const FETCH_MAX_BYTES = 40 * 1024 * 1024
// The panel needs an icon; any small PNG will do (1x1 white).
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64')
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' }
/**
 * What a panel shows until a picture comes (no `now` entry, no image entry
 * that has come yet): built in, one for each shape of the screen, and served
 * like any other picture. It never holds back a picture of the scheduler.
 */
export const DEFAULT_IMAGE_TITLE = 'App connected'
const DEFAULTS = {
  landscape: defaultPicture(dataUrlBytes(welcomePng)),
  portrait: defaultPicture(dataUrlBytes(welcomePortraitPng)),
}

/** The screen's two sizes: the app's page is 2560x1440, turned to portrait 1440x2560. */
const SCREEN = { landscape: { width: 2560, height: 1440 }, portrait: { width: 1440, height: 2560 } }
/** A rendered picture's name: picture, presentation, screen size and the room's lift (see renderName). */
const RENDER_NAME = /^([0-9a-f]{16})-(fill|mat-[a-z]+-\d+(?:\.\d)?)-(\d+)x(\d+)(?:-lift(\d+(?:\.\d+)?))?$/
/** The widest preview the web UI asks for. */
const MAX_PREVIEW_WIDTH = 1280

export class PanelAppError extends Error {}
/** An entry id the panel's scheduler does not have. */
export class NoSuchEntry extends PanelAppError {}

/** What the app says when it asks (all optional). */
export interface AppHello {
  reason: string // start, resume, wake, poll, retry, late, up
  build?: string
  code?: string
  screen?: string
  /** The screen's orientation as the panel's menu has it (systemcontrol.getOnScreenMenuOrientation). */
  orientation?: string
  battery?: number
  charging?: boolean
  /** file_id on the screen, "" for none. */
  shown?: string
  /** The panel's own clock, ms since 1970. */
  now?: number
  /** At a wake or resume: how long the panel was down before it, in seconds (the app's heartbeat gap). */
  gap?: number
}

/**
 * Just started or woken: an entry due within the early window counts as
 * this wake's (its alarm rang a little early). Decides both which url
 * pictures are downloaded for the question and the answer itself.
 */
export function isFreshWake(reason: string): boolean {
  return reason === 'start' || reason === 'wake'
}

/**
 * What the app does next. `sleep`: draw `image`, set the alarm to `wake_ms`
 * and sleep with network standby `standby`; `stay`: draw and ask again in
 * `wait_s`; `wait`: ask again in `wait_s`; `reboot`: restart the panel so the
 * launcher installs the package the server now offers.
 */
export interface NextAnswer {
  action: 'sleep' | 'stay' | 'wait' | 'reboot'
  file_id: string
  image: string
  title: string
  wait_s: number
  wake_at?: string
  wake_ms?: number
  wakes_ms: number[]
  standby: 'ON' | 'OFF'
  /** app.js on the server: a different one is loaded at once. */
  code: string
  /** Draw `image` even when the app remembers it on the screen (a new page after a start). */
  redraw: boolean
}

export type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo, UrlPicture } from '../api-schemas.js'

/**
 * A panel asleep in Wi-Fi standby on battery answered 60 s to 2.5 min into a
 * burst of one magic packet a second (Frame, E13), and not to a single one
 * (2026-12-14: woken 14 s into a burst after a lone packet did nothing): keep
 * sending this often until its app asks, for this long at most.
 */
export const WAKE_EVERY_MS = 1_000
export const WAKE_BURST_MS = 3 * 60_000
/**
 * Told to sleep, the app's JS runs on up to ~130 s after goToSleep() (and it
 * may first wait a minute for a refresh): magic packets or a start over MDC
 * in that time race the sleep (Frame 2026-10-30/11-01: the app never asked
 * again). Nothing is sent this long after a sleep answer, or after the app's
 * sleep report.
 */
export const GOING_DOWN_MS = 3 * 60_000
export const DOWN_AFTER_REPORT_MS = 150_000
/** An MDC session with a panel that does not answer: connected again every few seconds this long, magic packets meanwhile (on battery it answers 1-3 min into them, Frame E13). */
export const MDC_WAKE_WINDOW_MS = WAKE_BURST_MS + 10_000
export const MDC_RETRY_MS = 5_000

/**
 * What the server knows of a panel's app between its questions, kept in
 * memory (Frame's PanelApp fields): for the supervisor (supervisor.ts).
 */
export interface AppRuntime {
  /** Questions answered: a start over MDC is not sent when the app asked meanwhile. */
  contacts: number
  /** The last question or report (ms) but the going-down ones: a long download reports, it does not ask. */
  heardAt: number | null
  /** The app's last "sleep" or "reboot" report (ms): what is heard after it comes from the next wake. */
  wentDownAt: number | null
  /** The app's "sleep" report (ms): the panel is down DOWN_AFTER_REPORT_MS later. */
  sleepReportedAt: number | null
  /** That sleep set Tizen's alarm that starts the app at its wake (Wi-Fi off). */
  selfStart: boolean
  /** The time (ms, by the panel's clock) Samsung's daily screen refresh was moved to, from the sleep report. */
  refreshFor: number | null
  /** Starts over MDC (and installs) without a question since. */
  unanswered: number
  /** Starts over MDC of an app silent while awake, since its last question. */
  silentKicks: number
  kickedAt: number | null
  nudgedAt: number | null
  lookedAt: number | null
  reinstalledAt: number | null
  /** Reinstalled and not heard from since. */
  reinstallPending: boolean
  /** The alarm (ISO) Wake-on-LAN went out for when the panel did not wake at it. */
  wokenFor: string | null
  /** The alarm (ISO) the app was last noted to have missed. */
  missedWake: string | null
}

const newRuntime = (): AppRuntime => ({
  contacts: 0,
  heardAt: null,
  wentDownAt: null,
  sleepReportedAt: null,
  selfStart: false,
  refreshFor: null,
  unanswered: 0,
  silentKicks: 0,
  kickedAt: null,
  nudgedAt: null,
  lookedAt: null,
  reinstalledAt: null,
  reinstallPending: false,
  wokenFor: null,
  missedWake: null,
})

export interface PanelAppsOptions {
  /** For tests: MDC timeouts and pacing. */
  mdc?: MdcClientOptions
  /** For tests: how a magic packet goes out, and the burst's pacing. */
  wake?: (mac: string, host: string) => Promise<void>
  wakeBurst?: { everyMs: number; forMs: number }
  /** For tests: how soon a session that failed is tried again, and how long with magic packets. */
  mdcRetryMs?: number
  mdcWakeWindowMs?: number
  /** For tests: how a url entry's picture is downloaded. */
  download?: (url: string, signal: AbortSignal) => Promise<Uint8Array>
  log?: (panelId: string, message: string) => void
}

export class PanelApps {
  private readonly log: (panelId: string, message: string) => void
  private readonly wake: (mac: string, host: string) => Promise<void>
  /** The wake going on per panel (sendWake): waiting for the panel to be down, or sending magic packets. */
  private readonly wakeTimers = new Map<string, WakeTimer>()
  private readonly runtimes = new Map<string, AppRuntime>()
  /** The MDC session going on, per panel: a panel takes one at a time, and holds a dead one up to a minute. */
  private readonly sessions = new Map<string, Promise<unknown>>()
  /** The url entries' downloads going on (and the entry time each is for), per panel and url. */
  private readonly downloads = new PerPanelUrl<{ run: Promise<void>; forAt: number }>()
  /** When the last download of each url failed (ms), per panel: tried again FETCH_RETRY_MS later at the earliest. */
  private readonly downloadFailedAt = new PerPanelUrl<number>()
  /** What each panel does and its battery readings, for the battery estimate. */
  readonly battery: BatteryLog

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly settings: Settings,
    private readonly certs: CertificateStore,
    private readonly options: PanelAppsOptions = {},
  ) {
    this.log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`))
    this.wake = options.wake ?? wakePanel
    this.battery = new BatteryLog(db)
  }

  // -- URLs and files -------------------------------------------------------

  /** What the panel's app takes as its server: every request it makes goes below it. */
  serverUrl(panelId: string): string {
    return `${this.settings.requirePublicUrl()}/p/${panelId}`
  }

  /** The launcher's Custom app URL: it fetches sssp_config.xml and the package below it. */
  appUrl(panelId: string): string {
    return `${this.serverUrl(panelId)}/panel/app`
  }

  panelDir(panelId: string): string {
    return join(this.dataDir, 'panels', panelId)
  }

  packagePath(panelId: string): string {
    return join(this.panelDir(panelId), `${WIDGET}.wgt`)
  }

  /** The app's logic as the server serves it, with its version in front. */
  appCode(): string {
    return `window.FRAME_CODE = "${CODE_VERSION}";\n${appJs}`
  }

  // -- the package ----------------------------------------------------------

  packageInfo(panelId: string): PackageInfo | null {
    const row = this.db.select().from(panelPackages).where(eq(panelPackages.panelId, panelId)).get()
    if (!row || !existsSync(this.packagePath(panelId))) return null
    const { panelId: _, ...info } = row
    return info
  }

  /** What goes into the package: the page, the fallback copy of the logic, config.xml with `version` and where the server is. */
  packageFiles(panel: Panel, version: string): Record<string, Uint8Array> {
    const config = configXml.replace(/version="[^"]*" viewmodes/, `version="${version}" viewmodes`)
    const where = `window.FRAME_SERVER = ${JSON.stringify(this.serverUrl(panel.id))};\nwindow.FRAME_BUILD = ${JSON.stringify(version)};\n`
    return {
      'app.js': Buffer.from(appJs),
      'config.js': Buffer.from(where),
      'config.xml': Buffer.from(config),
      'icon.png': ICON,
      'index.html': Buffer.from(indexHtml),
    }
  }

  /** What a package depends on; a change means a new one. Not app.js, which the app loads from the server anyway. */
  source(panel: Panel): string | null {
    const fingerprint = this.certs.fingerprint()
    const url = this.settings.publicUrl
    if (!fingerprint || !url) return null
    const digest = createHash('sha256')
    for (const part of [configXml, indexHtml, `${url}/p/${panel.id}`, fingerprint]) digest.update(createHash('sha256').update(part).digest())
    return digest.digest('hex').slice(0, 12)
  }

  /**
   * The package for the current files, address and certificates, built and
   * signed when it is missing or out of date (and the certificates and the
   * public URL are there). A new version makes the app reboot the panel to
   * install it at its next question.
   */
  ensurePackage(panel: Panel): PackageInfo | null {
    const current = this.packageInfo(panel.id)
    const source = this.source(panel)
    if (source === null || current?.source === source) return current
    return this.buildPackage(panel, source, current?.version ?? null)
  }

  /**
   * The package again with the next version: the launcher installs it afresh
   * and starts it, the way out for an app it takes for running but that does
   * not run (Frame's _reinstall). Null without certificates or public URL.
   */
  rebuildPackage(panel: Panel): PackageInfo | null {
    const source = this.source(panel)
    if (source === null) return null
    return this.buildPackage(panel, source, this.packageInfo(panel.id)?.version ?? null)
  }

  private buildPackage(panel: Panel, source: string, previous: string | null): PackageInfo {
    const version = nextVersion(previous)
    const data = signPackage(this.packageFiles(panel, version), this.certs.identity('author'), this.certs.identity('distributor'))
    mkdirSync(this.panelDir(panel.id), { recursive: true })
    const tmp = `${this.packagePath(panel.id)}.part`
    writeFileSync(tmp, data)
    renameSync(tmp, this.packagePath(panel.id))
    const info: PackageInfo = { version, size: data.length, source, builtAt: nowIso() }
    this.db
      .insert(panelPackages)
      .values({ panelId: panel.id, ...info })
      .onConflictDoUpdate({ target: panelPackages.panelId, set: info })
      .run()
    this.log(panel.id, `app package ${version} (${data.length} bytes) built and signed`)
    return info
  }

  /** What the launcher reads to decide whether to install the package. */
  ssspConfig(panelId: string): string | null {
    const info = this.packageInfo(panelId)
    if (!info) return null
    return (
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<widget>\n<ver>${info.version}</ver>\n<size>${info.size}</size>\n` +
      `<widgetname>${WIDGET}</widgetname>\n<webtype>tizen</webtype>\n</widget>\n`
    )
  }

  // -- state ----------------------------------------------------------------

  /** The app's state; every panel gets its row when it is added (PanelRegistry.add). */
  state(panelId: string): AppState {
    const row = this.db.select().from(panelState).where(eq(panelState.panelId, panelId)).get()
    if (!row) throw new PanelAppError(`no panel ${panelId}`)
    const { panelId: _, ...state } = row
    return { ...state, scheduler: state.scheduler && normalizeScheduler(state.scheduler) }
  }

  /** The panel's app as the server knows it between questions (in memory). */
  runtime(panelId: string): AppRuntime {
    let runtime = this.runtimes.get(panelId)
    if (!runtime) this.runtimes.set(panelId, (runtime = newRuntime()))
    return runtime
  }

  /**
   * Milliseconds until a panel told to sleep is down for sure (GOING_DOWN_MS
   * after the sleep answer, DOWN_AFTER_REPORT_MS after the app's sleep
   * report); 0 when it is not going down.
   */
  downIn(panelId: string, now = Date.now()): number {
    const state = this.state(panelId)
    const runtime = this.runtime(panelId)
    const ends = [
      state.asleep && state.sleptAt ? Date.parse(state.sleptAt) + GOING_DOWN_MS : 0,
      runtime.sleepReportedAt !== null ? runtime.sleepReportedAt + DOWN_AFTER_REPORT_MS : 0,
    ]
    return Math.max(0, ...ends.map((end) => end - now))
  }

  /** Changes the panel's stored state (the supervisor's notes: asleep by itself, put down). */
  updateState(panelId: string, change: (state: AppState) => void): AppState {
    const state = this.state(panelId)
    change(state)
    this.save(panelId, state)
    return state
  }

  /** The configured scheduler differs from the one the panel follows: it has a change waiting. */
  pending(panelId: string): boolean {
    const state = this.state(panelId)
    return state.scheduler !== null && !sameScheduler(state.scheduler, this.scheduler(panelId))
  }

  private save(panelId: string, state: AppState): void {
    this.db.insert(panelState).values({ panelId, ...state }).onConflictDoUpdate({ target: panelState.panelId, set: state }).run()
  }

  status(panel: Panel, now = new Date()): AppStatus {
    const pkg = this.packageInfo(panel.id)
    const source = this.source(panel)
    let appUrl: string | null = null
    try {
      appUrl = this.appUrl(panel.id)
    } catch {
      // no public URL yet
    }
    const state = this.state(panel.id)
    const scheduler = this.scheduler(panel.id)
    const next = nextOccurrence(state.scheduler ?? scheduler, now, new Date(now.getTime() + MAX_AHEAD_MS), PICTURE_TYPES)
    return {
      state,
      package: pkg,
      packageOutdated: source !== null && pkg?.source !== source,
      scheduler,
      schedulerPending: state.scheduler !== null && !sameScheduler(state.scheduler, scheduler),
      nextImageAt: next ? toIso(next.at) : null,
      schedulerImages: this.schedulerImages(panel.id),
      urlPictures: this.urlPictures(panel.id),
      showing: this.showing(panel, state, state.scheduler ?? scheduler, now),
      battery: state.battery === null ? null : this.battery.estimate(panel.id, state.battery, state.charging === false, scheduler, now),
      appUrl,
      code: CODE_VERSION,
    }
  }

  // -- the app's questions --------------------------------------------------

  /** What the app shows and does next; it asked, so it is awake. */
  answer(panel: Panel, hello: AppHello, now = new Date()): NextAnswer {
    this.ensurePackage(panel)
    // The app reads the screen's rotation itself: pictures are laid out for it.
    const rotation = rotationOf(hello.orientation)
    if (rotation !== null && rotation !== panel.rotation) {
      this.storeRotation(panel.id, rotation)
      this.log(panel.id, `the app says the screen is at ${rotation}° (${hello.orientation})`)
      panel = { ...panel, rotation }
    }
    const state = this.state(panel.id)
    if (!state.active) this.log(panel.id, `the panel runs the app (${hello.build ?? 'unknown build'})`)
    if (hello.gap !== undefined) this.log(panel.id, `the app asks (${hello.reason}) after ${formatGap(hello.gap)} down`)
    state.active = true
    state.seenAt = toIso(now)
    state.build = hello.build || state.build
    state.code = hello.code || state.code
    state.screen = hello.screen || state.screen
    if (hello.battery !== undefined) state.battery = hello.battery
    if (hello.charging !== undefined) state.charging = hello.charging
    if (hello.shown !== undefined) state.shown = hello.shown || null
    state.asleep = false
    // It asked: it runs, whatever was started or reinstalled for it.
    const runtime = this.runtime(panel.id)
    runtime.contacts++
    runtime.heardAt = now.getTime()
    runtime.unanswered = 0
    runtime.silentKicks = 0
    runtime.reinstallPending = false
    // What the last sleep report said is of that sleep.
    runtime.sleepReportedAt = null
    runtime.selfStart = false
    runtime.refreshFor = null
    // Awake (a wake, after a sleep), and the level it read; on the charger the run on battery ends.
    const onBattery = state.charging === false
    this.battery.track(panel.id, now, 'awake', onBattery)
    if (hello.battery !== undefined) this.battery.note(panel.id, now, hello.battery, onBattery)

    // From this question on the panel follows the configured scheduler: a copy goes into its state.
    // Just woken (or started): an entry due within the early window is this wake's (see showing).
    const woke = isFreshWake(hello.reason)
    const scheduler = this.take(panel.id, state.scheduler, now, woke)
    state.scheduler = scheduler
    const deep = scheduler.standby === 'deep'

    const showing = this.showing(panel, state, scheduler, now, woke)
    const answer: NextAnswer = {
      action: 'stay',
      title: showing.image.title,
      wait_s: POLL_S,
      wakes_ms: [],
      standby: 'ON',
      code: CODE_VERSION,
      redraw: false,
      file_id: showing.file,
      image: `${this.serverUrl(panel.id)}/panel/images/${showing.file}.jpg`,
    }
    // Any start is a new, white page: draw the picture again. A turned screen needs nothing
    // here: the app draws by itself when the picture or the orientation changes.
    if (hello.reason === 'start' && hello.shown) answer.redraw = true

    const pkg = this.packageInfo(panel.id)
    if (pkg && hello.build && hello.build !== pkg.version && this.rebootDue(state, pkg.version, now)) {
      state.rebootTries = state.rebootFor === pkg.version ? state.rebootTries + 1 : 1
      state.rebootFor = pkg.version
      state.rebootAt = toIso(now)
      state.asleep = true
      // Back in a minute; the launcher installs the package at the boot but does not start the
      // app (Frame, E16): the supervisor does, as after an alarm.
      state.wakeAt = toIso(now)
      state.wakes = [toIso(now)]
      state.shown = null // the boot and the install draw over it
      this.save(panel.id, state)
      this.log(panel.id, `app ${hello.build} reboots the panel to install ${pkg.version}`)
      return { ...answer, action: 'reboot' }
    }

    // Not said this time (the app could not read it): as it was last.
    if (state.charging === true) {
      const spare = this.spare(scheduler, now)
      if (spare.length) {
        answer.wake_ms = spare[0]!.getTime()
        answer.wakes_ms = spare.slice(1).map((a) => a.getTime())
      }
      // The alarms set should the panel go to sleep by itself (unplugged, or its auto sleep).
      state.wakes = spare.map((d) => toIso(d))
      this.save(panel.id, state)
      return answer
    }

    // An entry within the early window is skipped only when its picture is the one going up
    // (a just woken panel, see showing): otherwise the panel waits or wakes for it.
    const early = this.early(scheduler)
    const tookEarly = showing.file === this.showingAt(panel, state, scheduler, now, early).file
    const wake = this.nextWake(scheduler, now, tookEarly ? early : 0)
    if (this.downloading(panel.id)) {
      // A url entry's picture is still on its way: draw what there is, and ask again for it.
      this.save(panel.id, state)
      return { ...answer, action: 'wait', wait_s: RETRY_S }
    }
    if (wake.getTime() - now.getTime() < MIN_SLEEP_MS) {
      // Too close to sleep for: stay up for it.
      this.save(panel.id, state)
      const wait = Math.min(60, Math.max(RETRY_S, Math.floor((wake.getTime() - now.getTime()) / 1000)))
      return { ...answer, action: 'wait', wait_s: wait }
    }
    // One alarm: the app starts itself at it (its Tizen alarm), so every wake runs the app.
    const alarmMs = deep ? this.onPanel(state, [wake], now) : [wake.getTime()]
    state.asleep = true
    state.wakeAt = toIso(wake)
    state.wakes = [toIso(wake)]
    state.standby = !deep
    state.sleptAt = toIso(now)
    this.save(panel.id, state)
    this.battery.track(panel.id, now, deep ? 'deep' : 'standby', onBattery)
    return {
      ...answer,
      action: 'sleep',
      wait_s: 0,
      wake_at: state.wakeAt,
      wake_ms: alarmMs[0],
      wakes_ms: [],
      standby: deep ? 'OFF' : 'ON',
    }
  }

  // -- the scheduler --------------------------------------------------------

  /** The panel's configured scheduler; every panel gets the default one when it is added (PanelRegistry.add). */
  scheduler(panelId: string): Scheduler {
    const row = this.db.select().from(panelSchedulers).where(eq(panelSchedulers.panelId, panelId)).get()
    if (!row) throw new PanelAppError(`no panel ${panelId}`)
    const entries = this.db
      .select({
        id: schedulerEntries.id,
        type: schedulerEntries.type,
        cron: schedulerEntries.cron,
        image: schedulerEntries.image,
        url: schedulerEntries.url,
        presentationType: schedulerEntries.presentationType,
        presentationConfig: schedulerEntries.presentationConfig,
        setAt: schedulerEntries.setAt,
      })
      .from(schedulerEntries)
      .where(eq(schedulerEntries.panelId, panelId))
      .orderBy(asc(schedulerEntries.position))
      .all()
    return normalizeScheduler({ standby: row.standby, entries: entries.map((e) => ({ ...e, takenAt: null })) })
  }

  /**
   * Saves the whole scheduler and the new pictures it shows, in one step;
   * the panel takes it at its next question (asleep with the Wi-Fi off, at
   * its next alarm). Its entries replace all there were (with new ids). A
   * now entry keeps the time it was set while its picture stays the same.
   * Every new picture is checked before anything is stored. Pictures nothing
   * uses any more (neither here nor in the scheduler the panel still
   * follows) are removed.
   */
  setScheduler(panelId: string, input: SchedulerChange, pictures: NewPicture[] = [], at = new Date()): Scheduler {
    if (input.entries.length > MAX_ENTRIES) throw new PanelAppError(`at most ${MAX_ENTRIES} entries`)
    if (input.entries.filter((e) => e.type === 'now').length > 1) throw new PanelAppError('at most one now entry')
    const resolve = this.pictures(panelId, pictures)
    const oldNow = nowEntry(this.scheduler(panelId))
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve, oldNow, at))
    resolve.store()
    this.storeScheduler(panelId, { standby: input.standby, entries })
    this.pruneSchedulerImages(panelId)
    return this.scheduler(panelId)
  }

  /**
   * Adds one entry at the end (with its new picture, if it brings one). A
   * now entry takes the place of the one there was.
   */
  addEntry(panelId: string, input: EntryChange, pictures: NewPicture[] = [], at = new Date()): SchedulerEntry {
    const scheduler = this.scheduler(panelId)
    const oldNow = nowEntry(scheduler)
    if (input.type === 'now' && oldNow) return this.updateEntry(panelId, oldNow.id, input, pictures, at)
    if (scheduler.entries.length >= MAX_ENTRIES) throw new PanelAppError(`at most ${MAX_ENTRIES} entries`)
    const resolve = this.pictures(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, null, at)
    resolve.store()
    const position = scheduler.entries.length
    const { id } = this.db
      .insert(schedulerEntries)
      .values({ panelId, position, ...entryColumns(entry) })
      .returning({ id: schedulerEntries.id })
      .get()
    this.pruneSchedulerImages(panelId)
    return { ...entry, id }
  }

  /**
   * Changes one entry, in its place (with its new picture, if it brings
   * one). Turned into a now entry, it takes the place of the one there was.
   */
  updateEntry(panelId: string, entryId: number, input: EntryChange, pictures: NewPicture[] = [], at = new Date()): SchedulerEntry {
    const scheduler = this.scheduler(panelId)
    const old = scheduler.entries.find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    const resolve = this.pictures(panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve, old.type === 'now' ? old : null, at)
    resolve.store()
    this.db.transaction((tx) => {
      const other = nowEntry(scheduler)
      if (entry.type === 'now' && other && other.id !== entryId) tx.delete(schedulerEntries).where(eq(schedulerEntries.id, other.id)).run()
      tx.update(schedulerEntries)
        .set(entryColumns(entry))
        .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId)))
        .run()
    })
    this.pruneSchedulerImages(panelId)
    return { ...entry, id: entryId }
  }

  /** Removes one entry. */
  removeEntry(panelId: string, entryId: number): void {
    const removed = this.db
      .delete(schedulerEntries)
      .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, entryId)))
      .run()
    if (!removed.changes) throw new NoSuchEntry(`no scheduler entry ${entryId}`)
    this.pruneSchedulerImages(panelId)
  }

  /** Standby and entries, in this order, replacing what there was. */
  private storeScheduler(panelId: string, scheduler: Scheduler): void {
    this.db.transaction((tx) => {
      tx.insert(panelSchedulers)
        .values({ panelId, standby: scheduler.standby })
        .onConflictDoUpdate({ target: panelSchedulers.panelId, set: { standby: scheduler.standby } })
        .run()
      tx.delete(schedulerEntries).where(eq(schedulerEntries.panelId, panelId)).run()
      if (scheduler.entries.length) {
        tx.insert(schedulerEntries)
          .values(scheduler.entries.map((e, position) => ({ panelId, position, ...entryColumns(e) })))
          .run()
      }
    })
  }

  /**
   * New pictures sent with a change, checked at once (before anything is
   * stored); `picture` resolves an entry's picture to a file id: a stored one
   * (`image`) or a new one (`upload`, its index). `store` keeps the new ones.
   */
  private pictures(panelId: string, pictures: NewPicture[]) {
    const checked = pictures.map((p) => ({ ...p, ...checkImage(p.data) }))
    const known = new Set(this.schedulerImages(panelId).map((i) => i.fileId))
    return {
      picture: (what: string, e: PictureChange): string => {
        if (e.upload === undefined || e.upload === null) {
          if (!e.image) throw new PanelAppError(`${what}: a picture entry needs a picture`)
          if (!known.has(e.image)) throw new PanelAppError(`${what}: no stored picture ${e.image}`)
          return e.image
        }
        const picture = checked[e.upload]
        if (!picture) throw new PanelAppError(`${what}: no new picture ${e.upload} was sent`)
        return picture.fileId
      },
      store: () => {
        for (const picture of checked) this.storeSchedulerImage(panelId, picture)
      },
    }
  }

  /** An entry from its change: a now entry keeps `oldNow`'s set time while its picture and presentation stay the same. */
  private entryOf(
    what: string,
    e: EntryChange,
    resolve: { picture: (what: string, e: PictureChange) => string },
    oldNow: SchedulerEntry | null,
    at: Date,
  ): SchedulerEntry {
    const shown = presentationOf(e)
    if (e.type === 'now') {
      const image = resolve.picture(what, e)
      const same = oldNow && oldNow.image === image && presentationKey(presentationOf(oldNow)) === presentationKey(shown)
      const setAt = same && oldNow.setAt ? oldNow.setAt : toIso(at)
      return { id: 0, type: 'now', cron: null, image, url: null, ...shown, setAt, takenAt: null }
    }
    if (!e.cron) throw new PanelAppError(`${what}: ${e.type === 'wake' ? 'a wake' : `an ${e.type}`} entry needs a time (cron)`)
    const image = e.type === 'image' ? resolve.picture(what, e) : null
    const url = e.type === 'url' ? checkUrl(what, e.url) : null
    return { id: 0, type: e.type, cron: e.cron, image, url, ...shown, setAt: null, takenAt: null }
  }

  /**
   * The copy of the configured scheduler the panel follows from this
   * question on. Its now entry counts from when the panel first took it,
   * and is gone (here and in the configured scheduler) once an image entry
   * has come after that.
   */
  private take(panelId: string, previous: Scheduler | null, at: Date, woke = false): Scheduler {
    const config = this.scheduler(panelId)
    const now = nowEntry(config)
    if (!now) return config
    const before = previous && nowEntry(previous)
    // The same now entry (saving the whole scheduler gives it a new id, not a new picture or set time).
    const same = before && before.image === now.image && before.setAt === now.setAt
    const takenAt = same && before.takenAt ? before.takenAt : toIso(at)
    const copy: Scheduler = { ...config, entries: config.entries.map((e) => (e.id === now.id ? { ...e, takenAt } : e)) }
    if (!this.nowOver(copy, at, woke ? this.early(copy) : 0)) return copy
    this.db
      .delete(schedulerEntries)
      .where(and(eq(schedulerEntries.panelId, panelId), eq(schedulerEntries.id, now.id), eq(schedulerEntries.setAt, now.setAt!)))
      .run()
    this.log(panelId, 'the now picture gave way to the next image entry')
    // The panel follows it no longer either: its picture can go.
    const taken: Scheduler = { ...config, entries: config.entries.filter((e) => e.id !== now.id) }
    this.db.update(panelState).set({ scheduler: taken }).where(eq(panelState.panelId, panelId)).run()
    this.pruneSchedulerImages(panelId)
    return taken
  }

  /**
   * Whether an image entry has come since the panel took the now entry, by
   * `ahead` (the early window for a panel just woken, else nothing: see
   * showing). An entry due within the early window of the wake that took it
   * is that wake's, not one after it.
   */
  private nowOver(scheduler: Scheduler, at: Date, ahead: number): boolean {
    const takenAt = nowEntry(scheduler)?.takenAt
    if (!takenAt) return false
    const last = lastOccurrence(scheduler, new Date(at.getTime() + ahead), new Date(takenAt), PICTURE_TYPES)
    return !!last && last.at.getTime() > Date.parse(takenAt) + this.early(scheduler)
  }

  /**
   * When the panel wakes next: its next entry after `skip`, at most MAX_AHEAD
   * away. A just woken panel shows an entry due within the early window at
   * once (alarms ring early, and the panel's clock gains in a deep sleep), and
   * so skips it here rather than waking again for it moments later. Any other
   * question skips nothing: the entry has not been shown yet.
   */
  nextWake(scheduler: Scheduler, now: Date, early = this.early(scheduler)): Date {
    const until = new Date(now.getTime() + MAX_AHEAD_MS)
    return nextOccurrence(scheduler, new Date(now.getTime() + early), until)?.at ?? until
  }

  /** How soon an entry counts as the current wake's. */
  private early(scheduler: Scheduler): number {
    return scheduler.standby === 'deep' ? CHANGE_EARLY_DEEP_MS : CHANGE_EARLY_MS
  }

  /**
   * Alarms of a sleep with the Wi-Fi off as the app sets them (ms): by the
   * panel's clock, which gains in that sleep, each ALARM_LEAD early. The app
   * sets the clock right as it goes to sleep when it is CLOCK_SET_OFF off by
   * then; else it keeps gaining from the last time it was set.
   */
  private onPanel(state: AppState, alarms: Date[], now: Date): number[] {
    const gain = state.clockGain ?? CLOCK_GAIN
    let since = now.getTime()
    if (state.clockSetAt !== null) {
      const setAt = Math.min(Date.parse(state.clockSetAt), now.getTime())
      const off = gain * (now.getTime() - setAt)
      if (Math.abs(off) < CLOCK_SET_OFF_MS) since = setAt
    }
    return alarms.map((a) => Math.floor(a.getTime() - ALARM_LEAD_MS + gain * (a.getTime() - since)))
  }

  /**
   * The spare alarms the app on the charger keeps set, so that unplugged
   * (it then sleeps at once, with the Wi-Fi off) it still wakes: its next
   * wake at least SPARE_LEAD ahead, and in Wi-Fi sleep also the next
   * SPARE_ALARMS half hours. Charging is no reason for the panel to stay up
   * either: woken by an alarm or Samsung's screen refresh, it goes back to
   * sleep (Wi-Fi off) after its auto sleep time on the charger too, and
   * without its next wake among the alarms an entry came at the next half
   * hour (2026-12-14: 19:45 shown at 20:00).
   */
  private spare(scheduler: Scheduler, now: Date): Date[] {
    const wake = this.nextWake(scheduler, now)
    const next = wake.getTime() - now.getTime() >= SPARE_LEAD_MS ? [wake] : []
    if (scheduler.standby === 'deep') return next
    const step = SPARE_EVERY_MS / 1000
    const first = Math.floor((now.getTime() + SPARE_LEAD_MS) / 1000 / step) * step + step
    const halves = Array.from({ length: SPARE_ALARMS }, (_, i) => new Date((first + i * step) * 1000))
    const all = [...next, ...halves].map((d) => d.getTime())
    return [...new Set(all)].sort((a, b) => a - b).map((ms) => new Date(ms))
  }

  /**
   * The app's "clock" report: the panel's clock was `before_s` off and was
   * set right (`after_s` ~0). Off since the last time it was set: what it
   * gains per second, the next alarms made up for it.
   */
  private noteClock(panelId: string, data: Record<string, unknown>, now: Date): void {
    const state = this.state(panelId)
    const before = data.before_s
    const after = data.after_s
    if (typeof before !== 'number') return
    if (state.clockSetAt !== null) {
      const spent = now.getTime() - Date.parse(state.clockSetAt)
      if (spent >= CLOCK_LEARN_AFTER_MS) {
        const gain = before / (spent / 1000)
        if (Math.abs(gain) <= CLOCK_GAIN_MAX) {
          state.clockGain = state.clockGain === null ? gain : (state.clockGain + gain) / 2
          this.log(panelId, `the panel's clock gained ${Math.round(before)} s in ${(spent / 3_600_000).toFixed(1)} h, counted as ${(state.clockGain * 100).toFixed(2)} %`)
        }
      }
    }
    if (data.ok === true && typeof after === 'number' && Math.abs(after) < CLOCK_SET_OFF_MS / 1000) state.clockSetAt = toIso(now)
    this.save(panelId, state)
  }

  /**
   * Reboot for `version`: once, and again `REBOOT_RETRY_MS` later while the
   * app still runs the older one, at most `REBOOT_TRIES` times, so a package
   * that does not install cannot keep the panel rebooting.
   */
  private rebootDue(state: AppState, version: string, now: Date): boolean {
    if (state.rebootFor !== version) return true
    if (state.rebootTries >= REBOOT_TRIES || state.rebootAt === null) return false
    return now.getTime() - Date.parse(state.rebootAt) >= REBOOT_RETRY_MS
  }

  /** What the app did: drew a picture, set its alarm, fell asleep, failed. */
  report(panelId: string, event: string, data: Record<string, unknown>, now = new Date()): void {
    const text = JSON.stringify(data).slice(0, event === 'probe' ? 12_000 : 2_000)
    this.addLog(panelId, event || 'unknown', text)
    if (event === 'error') this.log(panelId, `app error: ${text.slice(0, 600)}`)
    else if (event !== 'probe') this.log(panelId, `app ${event}: ${text.slice(0, 600)}`)
    const runtime = this.runtime(panelId)
    if (event === 'sleep' || event === 'reboot') runtime.wentDownAt = now.getTime()
    else runtime.heardAt = now.getTime()
    if (event === 'sleep') {
      // Down within DOWN_AFTER_REPORT_MS; with the Wi-Fi off, Tizen's alarm starts the app at its wake.
      runtime.sleepReportedAt = now.getTime()
      const launch = data.launch as { ok?: unknown; set?: unknown } | undefined
      runtime.selfStart = launch?.ok === true && Array.isArray(launch.set) && launch.set.length > 0
      runtime.refreshFor = typeof data.refreshFor === 'number' ? data.refreshFor : null
    }
    if (event === 'shown' && typeof data.file_id === 'string' && data.file_id) {
      const state = this.state(panelId)
      state.shown = data.file_id
      this.save(panelId, state)
      this.battery.drew(panelId)
    } else if (event === 'clock') {
      this.noteClock(panelId, data, now)
    }
  }

  events(panelId: string, limit = 50): LogEntry[] {
    const rows = this.db
      .select({ at: panelLog.at, event: panelLog.event, data: panelLog.data })
      .from(panelLog)
      .where(eq(panelLog.panelId, panelId))
      .orderBy(desc(panelLog.id))
      .limit(limit)
      .all()
    return rows.map((r) => ({ at: r.at, event: r.event, data: safeJson(r.data) }))
  }

  private addLog(panelId: string, event: string, data: string): void {
    this.db.insert(panelLog).values({ panelId, at: nowIso(), event, data }).run()
    // Keep the latest KEEP_LOG reports per panel.
    const oldest = this.db
      .select({ id: panelLog.id })
      .from(panelLog)
      .where(eq(panelLog.panelId, panelId))
      .orderBy(desc(panelLog.id))
      .limit(1)
      .offset(KEEP_LOG)
    this.db
      .delete(panelLog)
      .where(and(eq(panelLog.panelId, panelId), sql`${panelLog.id} <= (${oldest})`))
      .run()
  }

  // -- pictures -------------------------------------------------------------

  /**
   * What the panel shows by `scheduler` at `now` (see showingAt). An image or
   * url entry comes at its time; only a panel just woken (or started) takes
   * one due within the early window at once: its alarm rang a little early,
   * and it would otherwise draw the old picture and wake again moments later
   * (Frame's _change_early). Once on the screen, that picture stays at the
   * panel's next questions.
   */
  showing(panel: Panel, state: AppState, scheduler: Scheduler, now: Date, woke = false): Showing {
    const ahead = this.showingAt(panel, state, scheduler, now, this.early(scheduler))
    if (woke || ahead.file === state.shown) return ahead
    return this.showingAt(panel, state, scheduler, now, 0)
  }

  /**
   * What the panel shows by `scheduler` at `now`, counting entries due up to
   * `early` ms ahead as come: the `now` entry's picture while there is one,
   * else the picture of the latest image or url entry that has come (a url
   * entry not downloaded yet does not count), else the default picture.
   */
  private showingAt(panel: Panel, state: AppState, scheduler: Scheduler, now: Date, early: number): Showing {
    const size = this.screen(panel, state)
    const show = (image: ImageInfo, p: Presentation, from: Showing['from']): Showing => ({
      image,
      ...presentationOf(p),
      from,
      file: renderName(image.fileId, p, size, liftForLux(panel.roomLux)),
    })
    const current = nowEntry(scheduler)
    const nowImage = current?.image && !this.nowOver(scheduler, now, early) && this.schedulerImage(panel.id, current.image)
    if (nowImage) return show(nowImage, current, 'now')
    const entries = this.withDownloads(panel.id, scheduler).filter((e) => (e.type === 'image' || e.type === 'url') && e.image)
    const withImage: Scheduler = { ...scheduler, entries }
    const last = lastOccurrence(withImage, new Date(now.getTime() + early), new Date(now.getTime() - 366 * 86_400_000), PICTURE_TYPES)
    const image = last && this.schedulerImage(panel.id, last.entry.image!)
    if (image) return show(image, last.entry, 'entry')
    return show(DEFAULTS[size.width < size.height ? 'portrait' : 'landscape'].info, FILL, 'default')
  }

  /** The screen's size: turned to portrait, or as the app's page says while the rotation is not known. */
  private screen(panel: Panel, state: AppState): { width: number; height: number } {
    return portrait(panel, state) ? SCREEN.portrait : SCREEN.landscape
  }

  schedulerImages(panelId: string): ImageInfo[] {
    return this.db
      .select({
        fileId: schedulerImages.fileId,
        fileName: schedulerImages.fileName,
        mime: schedulerImages.mime,
        title: schedulerImages.title,
        uploadedAt: schedulerImages.uploadedAt,
      })
      .from(schedulerImages)
      .where(eq(schedulerImages.panelId, panelId))
      .orderBy(asc(schedulerImages.uploadedAt))
      .all()
  }

  private schedulerImage(panelId: string, fileId: string): ImageInfo | null {
    return this.schedulerImages(panelId).find((i) => i.fileId === fileId) ?? null
  }

  /** The pictures last downloaded for the url entries. */
  urlPictures(panelId: string): UrlPicture[] {
    return this.db
      .select({ url: urlPictures.url, fileId: urlPictures.fileId, forAt: urlPictures.forAt, fetchedAt: urlPictures.fetchedAt })
      .from(urlPictures)
      .where(eq(urlPictures.panelId, panelId))
      .all()
  }

  /** The scheduler's entries, url entries with their last download as their `image` (null before the first). */
  private withDownloads(panelId: string, scheduler: Scheduler): SchedulerEntry[] {
    const downloaded = new Map(this.urlPictures(panelId).map((p) => [p.url, p.fileId]))
    return scheduler.entries.map((e) => (e.type === 'url' ? { ...e, image: (e.url && downloaded.get(e.url)) || null } : e))
  }

  /** Whether a url entry's picture is being downloaded for the panel. */
  downloading(panelId: string): boolean {
    return this.downloads.has(panelId)
  }

  /**
   * Downloads the url entries' pictures that are due: the one of the latest
   * picture entry that has come (for a panel just woken, within the early
   * window too, see showing) when it is a url entry not downloaded for that
   * time yet, and those of url entries never downloaded. So every time a url
   * entry comes its picture is downloaded anew, and may be a different one.
   * Waits FETCH_WAIT at most (a longer download goes on). Never throws: a
   * download that fails is logged, and the picture before it stays.
   */
  async fetchDue(panelId: string, now = new Date(), woke = false): Promise<void> {
    const scheduler = this.scheduler(panelId)
    const entries = scheduler.entries.filter((e) => e.type === 'url' && e.url && e.cron)
    if (!entries.length) return
    const until = new Date(now.getTime() + (woke ? this.early(scheduler) : 0))
    const since = new Date(now.getTime() - 366 * 86_400_000)
    const done = new Map(this.urlPictures(panelId).map((p) => [p.url, Date.parse(p.forAt)]))
    const due = new Map<string, Date>()
    for (const e of entries) {
      if (done.has(e.url!)) continue
      // Never downloaded: for the last time it came, so that the next time downloads it again.
      due.set(e.url!, lastOccurrence({ ...scheduler, entries: [e] }, until, since, ['url'])?.at ?? new Date(0))
    }
    const last = lastOccurrence(scheduler, until, since, PICTURE_TYPES)
    if (last?.entry.type === 'url' && last.entry.url && (done.get(last.entry.url) ?? -Infinity) < last.at.getTime()) due.set(last.entry.url, last.at)
    if (!due.size) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, FETCH_WAIT_MS)
      timer.unref?.()
    })
    await Promise.race([Promise.all([...due].map(([url, forAt]) => this.fetchUrl(panelId, url, forAt))), waited])
    clearTimeout(timer)
  }

  /**
   * Downloads a url entry's picture and keeps it as the url's, once at a
   * time per url. One going on for an earlier time of the entry is not this
   * one's: another follows it.
   */
  private fetchUrl(panelId: string, url: string, forAt: Date): Promise<void> {
    const going = this.downloads.get(panelId, url)
    if (going && going.forAt >= forAt.getTime()) return going.run
    if (going) return going.run.then(() => this.fetchUrl(panelId, url, forAt))
    const failed = this.downloadFailedAt.get(panelId, url)
    if (failed !== undefined && Date.now() - failed < FETCH_RETRY_MS) return Promise.resolve()
    const download = this.options.download ?? downloadPicture
    const run = download(url, AbortSignal.timeout(FETCH_TIMEOUT_MS))
      .then(asPicture)
      .then((data) => {
        const picture = { data, title: url, ...checkImage(data) }
        const fetchedAt = nowIso()
        const row = { fileId: picture.fileId, forAt: toIso(forAt), fetchedAt }
        this.db.transaction(() => {
          this.storeSchedulerImage(panelId, picture)
          this.db
            .insert(urlPictures)
            .values({ panelId, url, ...row })
            .onConflictDoUpdate({ target: [urlPictures.panelId, urlPictures.url], set: row })
            .run()
        })
        this.downloadFailedAt.delete(panelId, url)
        this.log(panelId, `downloaded ${url} (${data.length} bytes, picture ${picture.fileId})`)
        this.pruneSchedulerImages(panelId)
      })
      .catch((err: Error) => {
        this.downloadFailedAt.set(panelId, url, Date.now())
        this.log(panelId, `downloading ${url} failed: ${err.message}`)
        try {
          this.addLog(panelId, 'download', JSON.stringify({ url, error: err.message }))
        } catch {
          // the panel is gone
        }
      })
      .finally(() => {
        if (this.downloads.get(panelId, url)?.run === run) this.downloads.delete(panelId, url)
      })
    this.downloads.set(panelId, url, { run, forAt: forAt.getTime() })
    return run
  }

  /** A checked picture for an image entry. */
  private storeSchedulerImage(panelId: string, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const dir = join(this.panelDir(panelId), 'scheduler-images')
    mkdirSync(dir, { recursive: true })
    const info: ImageInfo = { fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: nowIso() }
    writeFileSync(join(dir, info.fileName), data)
    this.db.insert(schedulerImages).values({ panelId, ...info }).onConflictDoUpdate({ target: [schedulerImages.panelId, schedulerImages.fileId], set: info }).run()
    return info
  }

  /**
   * Pictures neither the configured scheduler nor the one the panel still
   * follows uses, and their rendered copies; rendered copies of a picture in
   * another presentation go too.
   */
  private pruneSchedulerImages(panelId: string): void {
    const used = new Set<string>()
    const rendered = new Set<string>()
    const lift = liftForLux(this.db.select({ roomLux: panels.roomLux }).from(panels).where(eq(panels.id, panelId)).get()?.roomLux)
    const schedulers = [this.scheduler(panelId), this.state(panelId).scheduler]
    // Downloads for urls no entry has any more go first; their pictures with them.
    const urls = new Set(schedulers.flatMap((s) => s?.entries ?? []).flatMap((e) => (e.type === 'url' && e.url ? [e.url] : [])))
    for (const p of this.urlPictures(panelId)) {
      if (!urls.has(p.url)) this.db.delete(urlPictures).where(and(eq(urlPictures.panelId, panelId), eq(urlPictures.url, p.url))).run()
    }
    for (const s of schedulers) {
      for (const entry of s ? this.withDownloads(panelId, s) : []) {
        if (!entry.image) continue
        used.add(entry.image)
        for (const size of Object.values(SCREEN)) {
          rendered.add(renderFile(renderName(entry.image, presentationOf(entry), size, lift), 'panel'))
          rendered.add(renderFile(renderName(entry.image, presentationOf(entry), size), 'view'))
        }
      }
    }
    for (const image of this.schedulerImages(panelId)) {
      if (used.has(image.fileId)) continue
      this.db.delete(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileId, image.fileId))).run()
      rmSync(join(this.panelDir(panelId), 'scheduler-images', image.fileName), { force: true })
    }
    const dir = join(this.panelDir(panelId), 'rendered')
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) if (!rendered.has(name)) rmSync(join(dir, name), { force: true })
  }

  /** One of the panel's pictures (or a default one) by its file name: what the panel downloads and the web UI shows. */
  pictureFile(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileName === fileName) return { data: d.data, mime: d.info.mime }
    const info = this.schedulerImages(panelId).find((i) => i.fileName === fileName)
    if (!info) return null
    const path = join(this.panelDir(panelId), 'scheduler-images', info.fileName)
    return existsSync(path) ? { data: readFileSync(path), mime: info.mime } : null
  }

  /**
   * A picture set by hand before it became the scheduler's `now` entry
   * (migration 0008) may still be in images/: moved to scheduler-images/,
   * once at start (createContext). Files in images/ that are no scheduler
   * picture are left where they are.
   */
  moveLegacyPictures(): void {
    const root = join(this.dataDir, 'panels')
    if (!existsSync(root)) return
    for (const panelId of readdirSync(root)) {
      const legacy = join(root, panelId, 'images')
      if (!existsSync(legacy)) continue
      const dir = join(root, panelId, 'scheduler-images')
      for (const info of this.schedulerImages(panelId)) {
        const from = join(legacy, info.fileName)
        const to = join(dir, info.fileName)
        if (!existsSync(from) || existsSync(to)) continue
        mkdirSync(dir, { recursive: true })
        renameSync(from, to)
        this.log(panelId, `moved picture ${info.fileName} from images/ to scheduler-images/`)
      }
    }
  }
  /** One of the panel's pictures as uploaded (or a default one), by its file id. */
  private pictureSource(panelId: string, fileId: string): Buffer | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return d.data
    const info = this.schedulerImage(panelId, fileId)
    return info ? (this.pictureFile(panelId, info.fileName)?.data ?? null) : null
  }

  /**
   * A rendered picture by its name (`showing.file`, see renderName), made
   * the first time it is asked for and kept: by default the panel's copy,
   * what it downloads; `view` for the web UI. Null for a name that is not
   * one of the panel's pictures.
   */
  async rendered(panelId: string, name: string, { target = 'panel' }: { target?: Target } = {}): Promise<Buffer | null> {
    const m = RENDER_NAME.exec(name)
    const presentation = m && parsePresentationKey(m[2]!)
    const size = m && Object.values(SCREEN).find((s) => s.width === Number(m[3]) && s.height === Number(m[4]))
    const lift = Number(m?.[5] ?? 0)
    const source = m && presentation && size && lift <= LIFT_MOST && this.pictureSource(panelId, m[1]!)
    if (!source) return null
    const dir = join(this.panelDir(panelId), 'rendered')
    const path = join(dir, renderFile(name, target))
    if (existsSync(path)) return readFileSync(path)
    const jpeg = await renderPicture(source, presentation, size.width, size.height, { target, lift })
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${path}.tmp`, jpeg)
    renameSync(`${path}.tmp`, path)
    return jpeg
  }

  /**
   * A preview, `width` pixels wide, of a picture as the panel would show it
   * on its screen: a stored one by its file id, or new data not stored.
   */
  async preview(panel: Panel, picture: string | Uint8Array, presentation: Presentation, width: number): Promise<Buffer | null> {
    const size = this.screen(panel, this.state(panel.id))
    let full: Buffer | null
    if (typeof picture === 'string') {
      full = await this.rendered(panel.id, renderName(picture, presentation, size), { target: 'view' })
    } else {
      checkImage(picture)
      full = await renderPicture(picture, presentation, size.width, size.height, { target: 'view' })
    }
    if (!full) return null
    const w = Math.max(16, Math.min(MAX_PREVIEW_WIDTH, Math.round(width)))
    return sharp(full).resize({ width: w }).jpeg({ quality: 85 }).toBuffer()
  }


  /**
   * A new picture (or scheduler) reaches a panel in Wi-Fi sleep at once: it
   * is woken (Wake-on-LAN) and its app asks. In deep sleep it is out of
   * reach and takes the change at its next alarm. The magic packets go on in
   * the background (WAKE_EVERY_MS) until the app asks, WAKE_BURST_MS at most.
   * A panel told to sleep moments ago is still going down: the packets wait
   * until it is (downIn), as packets that came seconds after it went down
   * woke it too soon for the app to notice, and it never asked again (Frame,
   * 2026-11-01). Whether the packets went out or wait for it. `extra`: a wake
   * the scheduler did not set, counted for the battery estimate (not an alarm
   * the panel missed).
   */
  async wakeForChange(panel: Panel, what: string, { extra = true } = {}): Promise<boolean> {
    const state = this.state(panel.id)
    if (!panel.mac || !state.asleep || !state.standby) return false
    // It asked meanwhile, and took the change then (or the change is undone).
    const sent = await this.sendWake(panel, panel.mac, what, () => {
      if (this.pending(panel.id)) void this.wakeForChange(panel, what, { extra })
    })
    if (sent && extra) this.battery.sent(panel.id, new Date())
    return sent
  }

  /**
   * Wakes the panel on request (the web UI's Wake button), whatever the server
   * thinks its state is: the same magic packets as wakeForChange, until the
   * app asks. Only a panel with network standby on hears them; one in deep
   * sleep (Wi-Fi off) does not.
   */
  async wakeNow(panel: Panel): Promise<void> {
    if (!panel.mac) throw new PanelAppError('the MAC is not known yet: install the app once, so it is read over MDC')
    const what = 'a wake from the web UI'
    const again = (): void => void this.wakeNow(panel).catch(() => {})
    if (!(await this.sendWake(panel, panel.mac, what, again))) throw new PanelAppError('Wake-on-LAN failed: see the reports')
  }

  /** The magic packets (wakeForChange), or `again` once a panel that is going down is down. */
  private async sendWake(panel: Panel, mac: string, what: string, again: () => void): Promise<boolean> {
    const down = this.downIn(panel.id)
    if (down > 0) {
      const contacts = this.runtime(panel.id).contacts
      const handle = setTimeout(() => {
        this.endWakeTimer(panel.id, waiting)
        if (this.runtime(panel.id).contacts === contacts) again()
      }, down)
      handle.unref?.()
      const waiting: WakeTimer = { kind: 'waiting', cancel: () => clearTimeout(handle) }
      this.startWakeTimer(panel.id, waiting)
      this.log(panel.id, `waking it for ${what} once it is down, in ${Math.ceil(down / 1000)} s`)
      return true
    }
    try {
      await this.wake(mac, panel.host)
    } catch (err) {
      this.log(panel.id, `Wake-on-LAN failed: ${(err as Error).message}`)
      return false
    }
    this.log(panel.id, `woken for ${what}`)
    const { everyMs, forMs } = this.options.wakeBurst ?? { everyMs: WAKE_EVERY_MS, forMs: WAKE_BURST_MS }
    const since = Date.now()
    const handle = setInterval(() => {
      let asked: boolean
      try {
        const seen = this.state(panel.id).seenAt
        asked = seen !== null && Date.parse(seen) >= since - 1_000
      } catch {
        this.endWakeTimer(panel.id, sending) // the panel is gone
        return
      }
      if (asked || Date.now() - since >= forMs) {
        this.endWakeTimer(panel.id, sending)
        if (!asked) this.log(panel.id, `no answer to ${Math.round(forMs / 1000)} s of magic packets`)
        return
      }
      this.wake(mac, panel.host).catch(() => {})
    }, everyMs)
    handle.unref?.()
    const sending: WakeTimer = { kind: 'sending', cancel: () => clearInterval(handle) }
    this.startWakeTimer(panel.id, sending)
    return true
  }

  /** The panel's wake is now `timer`: the one before it (waiting or sending) stops. */
  private startWakeTimer(panelId: string, timer: WakeTimer): void {
    this.wakeTimers.get(panelId)?.cancel()
    this.wakeTimers.set(panelId, timer)
  }

  /** `timer` is over: stopped, and forgotten unless another wake took its place. */
  private endWakeTimer(panelId: string, timer: WakeTimer): void {
    timer.cancel()
    if (this.wakeTimers.get(panelId) === timer) this.wakeTimers.delete(panelId)
  }

  /** Whether a wake is under way (wakeForChange, wakeNow): magic packets going out, or waiting for the panel to be down first. */
  waking(panelId: string): boolean {
    return this.wakeTimers.has(panelId)
  }

  // -- getting the app onto the panel ---------------------------------------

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
    if (!this.ensurePackage(panel)) throw new PanelAppError('the app package could not be built')
    await this.session(
      panel,
      async (mdc) => {
        try {
          const mac = await mdc.macAddress()
          if (mac !== panel.mac) this.db.update(panels).set({ mac }).where(eq(panels.id, panel.id)).run()
        } catch (err) {
          this.log(panel.id, `reading the MAC failed: ${(err as Error).message}`)
        }
        try {
          this.storeRotation(panel.id, await mdc.rotation())
        } catch (err) {
          this.log(panel.id, `reading the screen rotation failed: ${(err as Error).message}`)
        }
        await this.startApp(mdc, panel.id)
      },
      { waking },
    )
    const runtime = this.runtime(panel.id)
    runtime.unanswered++
    runtime.kickedAt = Date.now() // a start: the launcher's question right after it needs none
    const state = this.state(panel.id)
    state.asleep = false
    state.installedAt = nowIso()
    this.save(panel.id, state)
    this.addLog(panel.id, 'install', JSON.stringify({ url: this.appUrl(panel.id) }))
    this.log(panel.id, `launcher pointed at ${this.appUrl(panel.id)} and the app started`)
    return this.status(panel)
  }

  /**
   * Starts the app in a session: the launcher pointed at the panel's app and
   * the Custom source selected. It installs the package when its version
   * differs, and starts it.
   */
  async startApp(mdc: MdcClient, panelId: string): Promise<void> {
    await mdc.setCustomAppUrl(this.appUrl(panelId))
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

  private storeRotation(panelId: string, rotation: Rotation): void {
    this.db.update(panels).set({ rotation }).where(eq(panels.id, panelId)).run()
  }

  /**
   * An MDC session with the panel, never at the same time as another one with
   * it (the panel takes one at a time and holds a dead one up to a minute).
   * `waking`: when it does not answer and its MAC is known, magic packets go
   * out and the session is tried again every few seconds, MDC_WAKE_WINDOW_MS
   * at most (Frame's waking_session); else one attempt.
   */
  async session<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, { waking = true } = {}): Promise<T> {
    const before = this.sessions.get(panel.id) ?? Promise.resolve()
    const run = before.then(() => this.openSession(panel, work, waking))
    const done = run.catch(() => {})
    this.sessions.set(panel.id, done)
    try {
      return await run
    } finally {
      if (this.sessions.get(panel.id) === done) this.sessions.delete(panel.id)
    }
  }

  private async openSession<T>(panel: Panel, work: (mdc: MdcClient) => Promise<T>, waking: boolean): Promise<T> {
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
    const mdc = new MdcClient(panel.host, panel.pin, this.options.mdc)
    const retryMs = this.options.mdcRetryMs ?? MDC_RETRY_MS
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

  /** Magic packets (WAKE_EVERY_MS) while the session is tried again every `retryMs`, until it opens. */
  private async connectWaking(panel: Panel, mac: string, mdc: MdcClient, retryMs: number): Promise<void> {
    this.log(panel.id, 'the panel does not answer MDC: Wake-on-LAN until it does')
    const send = () =>
      this.wake(mac, panel.host).catch((err: Error) => this.log(panel.id, `Wake-on-LAN failed: ${err.message}`))
    void send()
    const burst = setInterval(send, this.options.wakeBurst?.everyMs ?? WAKE_EVERY_MS)
    const deadline = Date.now() + (this.options.mdcWakeWindowMs ?? MDC_WAKE_WINDOW_MS)
    try {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, retryMs))
        try {
          await mdc.connect()
          return
        } catch (err) {
          if (!(err instanceof MdcConnectionError) || Date.now() >= deadline) throw err
        }
      }
    } finally {
      clearInterval(burst)
    }
  }

  /** Forgets everything on disk for a removed panel (its rows go with the panel). */
  removeFiles(panelId: string): void {
    rmSync(this.panelDir(panelId), { recursive: true, force: true })
  }
}

export { MdcError }

/** Values per panel and url (the url entries' downloads). */
class PerPanelUrl<V> {
  private readonly byPanel = new Map<string, Map<string, V>>()

  get(panelId: string, url: string): V | undefined {
    return this.byPanel.get(panelId)?.get(url)
  }

  set(panelId: string, url: string, value: V): void {
    let urls = this.byPanel.get(panelId)
    if (!urls) this.byPanel.set(panelId, (urls = new Map()))
    urls.set(url, value)
  }

  delete(panelId: string, url: string): void {
    const urls = this.byPanel.get(panelId)
    if (!urls) return
    urls.delete(url)
    if (!urls.size) this.byPanel.delete(panelId)
  }

  /** Whether the panel has any. */
  has(panelId: string): boolean {
    return this.byPanel.has(panelId)
  }
}

/** A wake under way: waiting until the panel is down (a timeout), or sending magic packets (an interval). */
interface WakeTimer {
  kind: 'waiting' | 'sending'
  cancel(): void
}

/** A picture as it is saved: a stored one (`image`) or a new one (`upload`), and how it is shown. */
interface PictureChange {
  image?: string | null
  upload?: number | null
  presentationType?: PresentationType
  /** The type's settings; any left out are its defaults. */
  presentationConfig?: Record<string, unknown>
}

/** One entry as it is saved: a time for image, url and wake entries, a picture for image and now entries, a URL for url entries. */
export interface EntryChange extends PictureChange {
  type: SchedulerEntry['type']
  cron?: string | null
  url?: string | null
}

/** A scheduler as it is saved. */
export interface SchedulerChange {
  standby: Scheduler['standby']
  entries: EntryChange[]
}

/**
 * A rendered picture's name: picture, presentation, screen size, and the
 * room's lift for the panel when there is one. The panel takes it as the
 * picture's file id, so any change is drawn.
 */
export function renderName(fileId: string, presentation: Presentation, size: { width: number; height: number }, lift = 0): string {
  return `${fileId}-${presentationKey(presentation)}-${size.width}x${size.height}${lift > 0 ? `-lift${lift}` : ''}`
}

/** A rendered picture's file in the cache: the panel's copy apart from the web UI's view. */
function renderFile(name: string, target: Target): string {
  return target === 'panel' ? `${name}.panel.jpg` : `${name}.jpg`
}

function defaultPicture(data: Buffer): { data: Buffer; info: ImageInfo } {
  const fileId = fileIdOf(data)
  return { data, info: { fileId, fileName: `${fileId}.png`, mime: 'image/png', title: DEFAULT_IMAGE_TITLE, uploadedAt: '' } }
}

/** A picture sent with a scheduler. */
export interface NewPicture {
  data: Uint8Array
  title?: string
}

interface CheckedImage {
  fileId: string
  ext: string
  mime: string
}

/**
 * A PNG or JPEG picture's file id (from its content), type and extension.
 * The type comes from the bytes: browsers send an empty or odd one for some
 * files (.jfif, pictures dragged from other apps).
 */
function checkImage(data: Uint8Array): CheckedImage {
  const mime = sniff(data)
  if (!mime) throw new PanelAppError('only PNG and JPEG pictures are supported')
  return { fileId: fileIdOf(data), ext: IMAGE_TYPES[mime]!, mime }
}

/** A url entry's URL: http or https. */
function checkUrl(what: string, url: string | null | undefined): string {
  const text = (url ?? '').trim()
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new PanelAppError(`${what}: a url entry needs a URL to download its picture from`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new PanelAppError(`${what}: only http and https URLs`)
  return text
}

/**
 * A picture from a URL, never from a cache on the way: the same URL may give
 * a different picture every time.
 */
async function downloadPicture(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(url, { signal, headers: { Accept: 'image/*', 'Cache-Control': 'no-cache', Pragma: 'no-cache' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > FETCH_MAX_BYTES) throw new Error('the picture is too large')
  const data = new Uint8Array(await res.arrayBuffer())
  if (data.length > FETCH_MAX_BYTES) throw new Error('the picture is too large')
  return data
}

/** A downloaded picture as PNG or JPEG: any other kind sharp reads (WebP, GIF, ...) becomes a PNG. */
async function asPicture(data: Uint8Array): Promise<Uint8Array> {
  try {
    if (sniff(data)) {
      await sharp(data).metadata()
      return data
    }
    return new Uint8Array(await sharp(data).png().toBuffer())
  } catch {
    throw new Error('not a picture')
  }
}

function dataUrlBytes(url: string): Buffer {
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
}

/** The screen stands upright: turned by 90 or 270 degrees, or (rotation unknown) the app's page is taller than wide. */
function portrait(panel: Panel, state: AppState): boolean {
  if (panel.rotation !== null) return panel.rotation === 90 || panel.rotation === 270
  const size = /^(\d+)x(\d+)/.exec(state.screen ?? '')
  return !!size && Number(size[2]) > Number(size[1])
}

/**
 * A rotation from the panel's menu orientation: "LANDSCAPE" (seen), and the
 * portrait ones by their degrees or, without, as the 270 MDC sets. Null for
 * none or one not understood.
 */
export function rotationOf(orientation: string | undefined): Rotation | null {
  const o = (orientation ?? '').toUpperCase()
  if (/270/.test(o)) return 270
  if (/180/.test(o)) return 180
  if (/90/.test(o)) return 90
  if (/PORTRAIT/.test(o)) return 270
  if (/LANDSCAPE/.test(o)) return 0
  return null
}

/** A down time in seconds, for the log: "45 s", "12 min", "7.5 h". */
function formatGap(seconds: number): string {
  if (seconds < 120) return `${seconds} s`
  if (seconds < 2 * 3600) return `${Math.round(seconds / 60)} min`
  return `${Math.round(seconds / 360) / 10} h`
}

function fileIdOf(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 16)
}

function sniff(data: Uint8Array): string | null {
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  return null
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
