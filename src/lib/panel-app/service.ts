import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import appJs from '../../../panel-app/app.js?raw'
import configXml from '../../../panel-app/config.xml?raw'
import indexHtml from '../../../panel-app/index.html?raw'
import welcomePng from '../../../panel-app/welcome.png?inline'
import type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo } from '../api-schemas.js'
import type { CertificateStore } from '../certificates/store.js'
import { and, desc, eq, sql } from 'drizzle-orm'
import { type Db, now as isoNow } from '../db.js'
import { CONTENT_SOURCE_CUSTOM, MdcClient, type MdcClientOptions, MdcError, wakeOnLan } from '../mdc/index.js'
import type { Panel } from '../panels/registry.js'
import { panelImages, panelLog, panelPackages, panels, panelState } from '../schema.js'
import type { Settings } from '../settings.js'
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
/** On the charger (or kept awake) the app asks this often. */
export const POLL_S = 10
/** How long a panel on battery sleeps until its next question; a schedule will decide this later. */
export const SLEEP_MS = 60 * 60_000
/** A reboot for a newer package that did not happen is asked again this much later, at most this often. */
export const REBOOT_RETRY_MS = 10 * 60_000
export const REBOOT_TRIES = 3
/** A screenshot asked for keeps the app up (and asked to take it) this long at most. */
export const CAPTURE_FOR_MS = 4 * 60_000
export const KEEP_LOG = 200
// The panel needs an icon; any small PNG will do (1x1 white).
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64')
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' }
/**
 * A panel's first picture, so a newly installed panel is not left blank: set
 * like an upload the first time it asks without one, and replaced by the next upload.
 */
const DEFAULT_IMAGE = Buffer.from(welcomePng.slice(welcomePng.indexOf(',') + 1), 'base64')
export const DEFAULT_IMAGE_TITLE = 'App connected'

export class PanelAppError extends Error {}

/** What the app says when it asks (all optional). */
export interface AppHello {
  reason: string // start, resume, wake, poll, retry, late, up
  build?: string
  code?: string
  screen?: string
  battery?: number
  charging?: boolean
  /** file_id on the screen, "" for none. */
  shown?: string
  /** The panel's own clock, ms since 1970. */
  now?: number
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
  capture: boolean
  /** Draw `image` even when the app remembers it on the screen (a new page after a start). */
  redraw: boolean
}

export type { AppState, AppStatus, ImageInfo, LogEntry, PackageInfo } from '../api-schemas.js'

export interface PanelAppsOptions {
  /** For tests: MDC timeouts and pacing. */
  mdc?: MdcClientOptions
  log?: (panelId: string, message: string) => void
}

export class PanelApps {
  private readonly log: (panelId: string, message: string) => void

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly settings: Settings,
    private readonly certs: CertificateStore,
    private readonly options: PanelAppsOptions = {},
  ) {
    this.log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`))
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

  screenshotPath(panelId: string): string {
    return join(this.panelDir(panelId), 'screenshot.jpg')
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

  private buildPackage(panel: Panel, source: string, previous: string | null): PackageInfo {
    const version = nextVersion(previous)
    const data = signPackage(this.packageFiles(panel, version), this.certs.identity('author'), this.certs.identity('distributor'))
    mkdirSync(this.panelDir(panel.id), { recursive: true })
    const tmp = `${this.packagePath(panel.id)}.part`
    writeFileSync(tmp, data)
    renameSync(tmp, this.packagePath(panel.id))
    const info: PackageInfo = { version, size: data.length, source, builtAt: isoNow() }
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

  state(panelId: string): AppState {
    // Every panel gets its row when it is added; this only covers a missing one.
    this.db.insert(panelState).values({ panelId }).onConflictDoNothing().run()
    const { panelId: _, ...state } = this.db.select().from(panelState).where(eq(panelState.panelId, panelId)).get()!
    return state
  }

  private save(panelId: string, state: AppState): void {
    this.db.insert(panelState).values({ panelId, ...state }).onConflictDoUpdate({ target: panelState.panelId, set: state }).run()
  }

  status(panel: Panel): AppStatus {
    const pkg = this.packageInfo(panel.id)
    const source = this.source(panel)
    const shot = this.screenshotPath(panel.id)
    let appUrl: string | null = null
    try {
      appUrl = this.appUrl(panel.id)
    } catch {
      // no public URL yet
    }
    return {
      state: this.state(panel.id),
      package: pkg,
      packageOutdated: source !== null && pkg?.source !== source,
      image: this.image(panel.id),
      screenshotAt: existsSync(shot) ? this.screenshotTime(panel.id) : null,
      appUrl,
      code: CODE_VERSION,
    }
  }

  private screenshotTime(panelId: string): string | null {
    const row = this.db
      .select({ at: panelLog.at })
      .from(panelLog)
      .where(and(eq(panelLog.panelId, panelId), eq(panelLog.event, 'capture-saved')))
      .orderBy(desc(panelLog.id))
      .limit(1)
      .get()
    return row?.at ?? null
  }

  // -- the app's questions --------------------------------------------------

  /** What the app shows and does next; it asked, so it is awake. */
  answer(panel: Panel, hello: AppHello, now = new Date()): NextAnswer {
    this.ensurePackage(panel)
    const state = this.state(panel.id)
    if (!state.active) this.log(panel.id, `the panel runs the app (${hello.build ?? 'unknown build'})`)
    state.active = true
    state.seenAt = iso(now)
    state.build = hello.build || state.build
    state.code = hello.code || state.code
    state.screen = hello.screen || state.screen
    if (hello.battery !== undefined) state.battery = hello.battery
    if (hello.charging !== undefined) state.charging = hello.charging
    if (hello.shown !== undefined) state.shown = hello.shown || null
    state.asleep = false

    const image = this.image(panel.id) ?? this.setImage(panel.id, DEFAULT_IMAGE, 'image/png', DEFAULT_IMAGE_TITLE)
    const answer: NextAnswer = {
      action: 'stay',
      title: image.title,
      wait_s: POLL_S,
      wakes_ms: [],
      standby: 'ON',
      code: CODE_VERSION,
      capture: false,
      redraw: false,
      file_id: image.fileId,
      image: `${this.serverUrl(panel.id)}/panel/images/${image.fileName}`,
    }
    // Any start is a new, white page: draw the picture again.
    if (hello.reason === 'start' && hello.shown) answer.redraw = true

    const pkg = this.packageInfo(panel.id)
    if (pkg && hello.build && hello.build !== pkg.version && this.rebootDue(state, pkg.version, now)) {
      state.rebootTries = state.rebootFor === pkg.version ? state.rebootTries + 1 : 1
      state.rebootFor = pkg.version
      state.rebootAt = iso(now)
      state.asleep = true
      state.wakeAt = iso(now)
      state.shown = null // the boot and the install draw over it
      this.save(panel.id, state)
      this.log(panel.id, `app ${hello.build} reboots the panel to install ${pkg.version}`)
      return { ...answer, action: 'reboot' }
    }

    const captureAsked = state.captureAsked ? Date.parse(state.captureAsked) : null
    if (captureAsked !== null && now.getTime() - captureAsked > CAPTURE_FOR_MS) state.captureAsked = null
    const capture = state.captureAsked !== null
    const keptAwake = state.keepAwakeUntil !== null && now.getTime() < Date.parse(state.keepAwakeUntil)
    if (hello.charging || keptAwake || capture) {
      answer.capture = capture
      this.save(panel.id, state)
      return answer
    }

    const wake = new Date(now.getTime() + SLEEP_MS)
    state.asleep = true
    state.wakeAt = iso(wake)
    state.sleptAt = iso(now)
    this.save(panel.id, state)
    return { ...answer, action: 'sleep', wait_s: 0, wake_at: state.wakeAt, wake_ms: wake.getTime() }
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
  report(panelId: string, event: string, data: Record<string, unknown>): void {
    const text = JSON.stringify(data).slice(0, event === 'probe' ? 12_000 : 2_000)
    this.addLog(panelId, event || 'unknown', text)
    if (event === 'error') this.log(panelId, `app error: ${text.slice(0, 600)}`)
    else if (event !== 'probe') this.log(panelId, `app ${event}: ${text.slice(0, 600)}`)
    if (event === 'shown' && typeof data.file_id === 'string' && data.file_id) {
      const state = this.state(panelId)
      state.shown = data.file_id
      this.save(panelId, state)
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
    this.db.insert(panelLog).values({ panelId, at: isoNow(), event, data }).run()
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

  // -- owner's requests -----------------------------------------------------

  /** The app stays up (asking every `POLL_S`) until then; null lets it sleep again at its next question. */
  keepAwake(panelId: string, minutes: number | null, now = new Date()): AppState {
    const state = this.state(panelId)
    state.keepAwakeUntil = minutes ? iso(new Date(now.getTime() + minutes * 60_000)) : null
    this.save(panelId, state)
    return state
  }

  /** The app takes a screenshot at its next question while awake, and sends it to /panel/capture. */
  askCapture(panelId: string, now = new Date()): AppState {
    const state = this.state(panelId)
    state.captureAsked = iso(now)
    this.save(panelId, state)
    return state
  }

  /** The screenshot the app took; false when it is not a JPEG. */
  saveCapture(panelId: string, data: Uint8Array): boolean {
    if (data[0] !== 0xff || data[1] !== 0xd8) return false
    mkdirSync(this.panelDir(panelId), { recursive: true })
    const tmp = `${this.screenshotPath(panelId)}.part`
    writeFileSync(tmp, data)
    renameSync(tmp, this.screenshotPath(panelId))
    const state = this.state(panelId)
    state.captureAsked = null
    this.save(panelId, state)
    this.addLog(panelId, 'capture-saved', JSON.stringify({ bytes: data.length }))
    return true
  }

  // -- pictures -------------------------------------------------------------

  image(panelId: string): ImageInfo | null {
    const row = this.db.select().from(panelImages).where(eq(panelImages.panelId, panelId)).get()
    if (!row) return null
    const { panelId: _, ...image } = row
    return image
  }

  imagePath(panelId: string, fileName: string): string | null {
    const image = this.image(panelId)
    if (!image || image.fileName !== fileName) return null
    const path = join(this.panelDir(panelId), 'images', image.fileName)
    return existsSync(path) ? path : null
  }

  /**
   * The picture the panel shows from its next question on. The panel's page
   * is 2560x1440: a picture of exactly that size is shown pixel for pixel.
   */
  setImage(panelId: string, data: Uint8Array, mime: string, title = ''): ImageInfo {
    const ext = IMAGE_TYPES[mime]
    if (!ext) throw new PanelAppError('only PNG and JPEG pictures are supported')
    if (!sniff(data, mime)) throw new PanelAppError(`the file is not a ${ext.toUpperCase()} picture`)
    const fileId = createHash('sha256').update(data).digest('hex').slice(0, 16)
    const dir = join(this.panelDir(panelId), 'images')
    const old = this.image(panelId)
    mkdirSync(dir, { recursive: true })
    const info: ImageInfo = { fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: isoNow() }
    writeFileSync(join(dir, info.fileName), data)
    this.db.insert(panelImages).values({ panelId, ...info }).onConflictDoUpdate({ target: panelImages.panelId, set: info }).run()
    if (old && old.fileName !== info.fileName) rmSync(join(dir, old.fileName), { force: true })
    return info
  }

  imageData(panelId: string): { data: Buffer; mime: string } | null {
    const image = this.image(panelId)
    const path = image && this.imagePath(panelId, image.fileName)
    return image && path ? { data: readFileSync(path), mime: image.mime } : null
  }

  /** The panel's current picture, when asked for by its file name. */
  imageFile(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    const image = this.image(panelId)
    const path = this.imagePath(panelId, fileName)
    return image && path ? { data: readFileSync(path), mime: image.mime } : null
  }

  // -- getting the app onto the panel ---------------------------------------

  /**
   * Initializes the panel: points its launcher at this panel's app and selects
   * the Custom source, so it downloads and installs the package (when the
   * version differs) and starts the app at once. Wakes it first when its MAC
   * is known, and reads the MAC for the next time.
   */
  async install(panel: Panel): Promise<AppStatus> {
    this.settings.requirePublicUrl()
    if (!this.certs.present()) throw new PanelAppError('no signing certificates yet: upload them on the Certificates page first')
    if (!panel.pin) throw new PanelAppError("set the panel's MDC PIN first")
    if (!this.ensurePackage(panel)) throw new PanelAppError('the app package could not be built')
    if (panel.mac) {
      try {
        await wakeOnLan(panel.mac)
      } catch (err) {
        this.log(panel.id, `Wake-on-LAN failed: ${(err as Error).message}`)
      }
    }
    const mdc = new MdcClient(panel.host, panel.pin, this.options.mdc)
    await mdc.connect({ attempts: panel.mac ? 4 : 1, retryDelayMs: 5_000 })
    try {
      try {
        const mac = await mdc.macAddress()
        if (mac !== panel.mac) this.db.update(panels).set({ mac }).where(eq(panels.id, panel.id)).run()
      } catch (err) {
        this.log(panel.id, `reading the MAC failed: ${(err as Error).message}`)
      }
      await mdc.setCustomAppUrl(this.appUrl(panel.id))
      await mdc.setContentSource(CONTENT_SOURCE_CUSTOM)
    } finally {
      await mdc.close()
    }
    const state = this.state(panel.id)
    state.asleep = false
    state.installedAt = isoNow()
    this.save(panel.id, state)
    this.addLog(panel.id, 'install', JSON.stringify({ url: this.appUrl(panel.id) }))
    this.log(panel.id, `launcher pointed at ${this.appUrl(panel.id)} and the app started`)
    return this.status(panel)
  }

  /** Forgets everything on disk for a removed panel (its rows go with the panel). */
  removeFiles(panelId: string): void {
    rmSync(this.panelDir(panelId), { recursive: true, force: true })
  }
}

export { MdcError }

function iso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function sniff(data: Uint8Array, mime: string): boolean {
  if (mime === 'image/png') return data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
  return data[0] === 0xff && data[1] === 0xd8
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
