import { join, resolve } from 'node:path'
import { CertificateStore } from './certificates/store.js'
import { type Clock, systemClock } from './clock.js'
import { type Db, openDb } from './db.js'
import { type MdcClientOptions, wakePanel } from './mdc/index.js'
import { BatteryLog } from './panel-app/battery/log.js'
import { AppConversation } from './panel-app/conversation/conversation.js'
import { PanelEvents } from './panel-app/events.js'
import { AppInstaller } from './panel-app/package/installer.js'
import { AppPackages } from './panel-app/package/packages.js'
import { PanelDevice } from './panel-app/device/panel-device.js'
import { PanelScreen } from './panel-app/pictures/panel-screen.js'
import { PictureLibrary } from './panel-app/pictures/library.js'
import { PicturePruner } from './panel-app/pictures/pruner.js'
import { RenderCache, type RenderCacheOptions } from './panel-app/pictures/render-cache.js'
import { PreviewBusyError, previewLimits } from './panel-app/pictures/render-limiter.js'
import { RenderSpecs } from './panel-app/pictures/render-specs.js'
import { SchedulerEditor } from './panel-app/scheduler/editor.js'
import { PlaylistEditor } from './panel-app/playlist/editor.js'
import { PlaylistRotation } from './panel-app/playlist/rotation.js'
import { BatteryRepo } from './panel-app/store/battery-repo.js'
import { PackageRepo } from './panel-app/store/package-repo.js'
import { PanelLog } from './panel-app/store/panel-log.js'
import { PanelStateRepo } from './panel-app/store/panel-state-repo.js'
import { PictureRepo } from './panel-app/store/picture-repo.js'
import { SchedulerRepo } from './panel-app/store/scheduler-repo.js'
import { PlaylistPictureRepo } from './panel-app/store/playlist-picture-repo.js'
import { PlaylistRepo } from './panel-app/store/playlist-repo.js'
import { transactionOf } from './panel-app/store/transaction.js'
import { UrlPictureRepo } from './panel-app/store/url-picture-repo.js'
import { PanelStateStore } from './panel-app/lifecycle/state-store.js'
import { PanelActivity } from './panel-app/lifecycle/activity.js'
import { PanelStatus } from './panel-app/status.js'
import { Supervisor } from './panel-app/lifecycle/supervisor.js'
import { type Timings, type TimingsChange, withTimings } from './panel-app/timings.js'
import { UrlPictureFetcher } from './panel-app/pictures/url-pictures.js'
import { WakeOnLan } from './panel-app/device/wake-on-lan.js'
import { PanelRegistry } from './panels/registry.js'
import { Settings } from './settings.js'
import { WebSocketHub } from './websocket/hub.js'
import { LiveUpdates } from './websocket/live-updates.js'

/** The panels' own app (src/lib/panel-app), one service per job; built by panelApp() below. */
export interface PanelApp {
  /** Where the time and the timers come from. */
  clock: Clock
  timings: Timings
  /** What each panel does and its battery readings, for the battery estimate. */
  battery: BatteryLog
  /** The signed package per panel, its URLs and the app's code. */
  packages: AppPackages
  /** The app's reports and the server's notes, per panel. */
  panelLog: PanelLog
  /** The app's persisted state and its in-memory runtime. */
  states: PanelStateStore
  /** The uploaded pictures and the built-in defaults. */
  pictures: PictureLibrary
  /** What each panel's screen may be given, and the names of those renders. */
  renderSpecs: RenderSpecs
  /** The pictures as rendered for the screen, and previews. */
  renders: RenderCache
  /** What happened, for whatever follows (wired in panelApp()). */
  events: PanelEvents
  /** The configured scheduler as the web UI edits it. */
  schedulers: SchedulerEditor
  /** The playlists, shared by all panels, as the web UI edits them (playlist/). */
  playlists: PlaylistEditor
  /** A playlist as a panel shows it, from where that panel is in it: the picture its current playlist entry shows, advancing when that entry comes around (playlist/rotation.ts). */
  playlistRotation: PlaylistRotation
  /** The url entries' downloads going on (what they gave: PanelStatus, the screen). */
  urls: UrlPictureFetcher
  /** The url pictures as stored: each panel's downloads by URL (the playlists' previews, the pruner). */
  downloads: UrlPictureRepo
  /** What the panel shows and when, and its screen size. */
  screen: PanelScreen
  /** Magic packets. */
  wol: WakeOnLan
  /** MDC sessions, starting the app, the rotation. */
  device: PanelDevice
  /** The app's questions (/next) and reports (/report). */
  conversation: AppConversation
  /** What the panel is doing right now (a wake, a download, a picture shown, an install), for the web UI. */
  activity: PanelActivity
  /** The panel's app as the API shows it. */
  status: PanelStatus
  /** Getting the app onto a panel. */
  installer: AppInstaller
  /** The WebSocket clients connected at /ws. */
  websocket: WebSocketHub
  /** The data the web UI shows, pushed to those clients as it changes. */
  live: LiveUpdates
}

/** Everything the routes work with; one per server (and one per test). */
export interface Context extends PanelApp {
  dataDir: string
  db: Db
  settings: Settings
  panels: PanelRegistry
  certs: CertificateStore
  /** Keeps the panels' apps running; started by the server (src/app.ts), not here. */
  supervisor: Supervisor
}

export interface PanelAppOptions {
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
  /** For tests: how many previews may render at once and how many may wait. Default: PREVIEW_CONCURRENCY/PREVIEW_QUEUE. */
  previewLimits?: RenderCacheOptions['limits']
  /** For tests: replace the renderer (a slow or throwing one). Default: the real one. */
  render?: RenderCacheOptions['render']
  /** For tests/logs: where the preview lines go. Default: console.log. */
  previewLog?: RenderCacheOptions['log']
  log?: (panelId: string, message: string) => void
}

export interface ContextOptions {
  /** Defaults to DATA_DIR, else ./data. */
  dataDir?: string
  /** ':memory:' for tests; defaults to <dataDir>/em32dx.db. */
  dbPath?: string
  env?: NodeJS.ProcessEnv
  app?: PanelAppOptions
}

export function createContext(options: ContextOptions = {}): Context {
  const env = options.env ?? process.env
  const dataDir = resolve(options.dataDir ?? env.DATA_DIR ?? 'data')
  const db = openDb(options.dbPath ?? join(dataDir, 'em32dx.db'))
  const settings = new Settings(env)
  const certs = new CertificateStore(db, dataDir)
  const panels = new PanelRegistry(db)
  const app = panelApp(db, dataDir, settings, certs, panels, {
    ...options.app,
    previewLimits: options.app?.previewLimits ?? previewLimits(env),
  })
  return {
    dataDir,
    db,
    settings,
    panels,
    certs,
    ...app,
    supervisor: new Supervisor(panels, app, { log: options.app?.log }),
  }
}

/** Wires the panel app's services, and at the end what follows which event. */
export function panelApp(
  db: Db,
  dataDir: string,
  settings: Settings,
  certs: CertificateStore,
  panels: PanelRegistry,
  options: PanelAppOptions = {},
): PanelApp {
  const log = options.log ?? ((id, message) => console.log(`[panel ${id}] ${message}`))
  const clock = options.clock ?? systemClock
  const timings = withTimings(options.timings)
  const events = new PanelEvents(log)
  const activity = new PanelActivity(clock, events)
  const battery = new BatteryLog(new BatteryRepo(db))
  const packages = new AppPackages(new PackageRepo(db, dataDir), settings, certs, clock, log)
  const panelLog = new PanelLog(db, clock)
  const states = new PanelStateStore(new PanelStateRepo(db), timings.wake)
  const transaction = transactionOf(db)
  const playlistPictures = new PlaylistPictureRepo(db, dataDir)
  playlistPictures.adopt() // before anything is pruned
  const pictures = new PictureLibrary(new PictureRepo(db, dataDir), playlistPictures, clock)
  const schedulerRepo = new SchedulerRepo(db)
  const playlistRepo = new PlaylistRepo(db)
  const downloads = new UrlPictureRepo(db)
  const renderSpecs = new RenderSpecs(panels, schedulerRepo, playlistRepo, states, downloads, pictures)
  const renders = new RenderCache(dataDir, pictures, renderSpecs, {
    limits: options.previewLimits,
    render: options.render,
    log: options.previewLog,
  })
  const schedulers = new SchedulerEditor(schedulerRepo, playlistRepo, transaction, pictures, clock, events)
  const playlists = new PlaylistEditor(playlistRepo, transaction, pictures, events)
  const playlistRotation = new PlaylistRotation(playlistRepo, pictures, clock)
  const urls = new UrlPictureFetcher(downloads, transaction, pictures, panelLog, clock, timings.fetch, log, events, { download: options.download })
  const pruner = new PicturePruner(playlistRepo, downloads, pictures, renderSpecs, renders)
  const screen = new PanelScreen(pictures, downloads, playlistRotation, timings.sleep)
  const wol = new WakeOnLan(
    options.wake ?? wakePanel,
    {
      msUntilSurelyDown: (panelId) => states.msUntilSurelyDown(panelId, clock.now()),
      questionsAnswered: (panelId) => states.runtime(panelId).questionsAnswered,
      seenAt: (panelId) => {
        const seen = states.get(panelId).seenAt
        return seen === null ? null : Date.parse(seen)
      },
      inStandby: (panelId) => {
        const state = states.get(panelId)
        return state.asleep && !!state.standby
      },
      schedulerPending: (panelId) => status.schedulerPending(panelId),
    },
    clock,
    timings.wake,
    log,
    events,
  )
  const device = new PanelDevice(panels, packages, wol, clock, timings, activity, log, options.mdc)
  const conversation = new AppConversation({ panels, transaction, packages, states, schedulers: schedulerRepo, playlists: playlistRotation, screen, urls, downloads, device, events, panelLog, clock, timings, log, activity })
  const status = new PanelStatus({ packages, states, schedulers: schedulerRepo, screen, playlists: playlistRotation, pictures, renderSpecs, downloads, battery, clock, activity })
  const installer = new AppInstaller({ settings, certs, packages, device, states, panelLog, status, clock, log, activity })
  const websocket = new WebSocketHub()
  const live = new LiveUpdates(websocket, { panels, status, certs, playlists, downloads }, log)

  // What follows what (in this order).
  // A picture no entry, download or panel uses any more goes (PicturePruner).
  events.on('schedulerChanged', (e) => pruner.prune(e.panelId))
  events.on('nowEntryExpired', (e) => pruner.prune(e.panelId))
  events.on('urlPictureStored', (e) => pruner.prune(e.panelId))
  events.on('urlPictureStored', () => pruner.prunePlaylists())
  events.on('playlistChanged', () => {
    for (const panel of panels.list()) pruner.prune(panel.id)
    pruner.prunePlaylists()
  })
  // A changed scheduler: what the panel needs now.
  events.on('schedulerChanged', (e) => void conversation.fetchDue(e.panelId)) // a new url entry's first picture, for the web UI
  events.on('schedulerChanged', async (e) => {
    const panel = panels.get(e.panelId)
    if (panel && (await wol.wakeForChange(panel, e.what))) activity.wake(e.panelId, e.what)
  })
  // A changed playlist: a url entry's picture that comes next is fetched for each panel showing it;
  // the panels take what changed at their next question, so no wake is sent for an edit.
  events.on('playlistChanged', () => {
    for (const panel of panels.list()) void conversation.fetchDue(panel.id)
  })
  events.on('playlistStepped', (e) => void conversation.fetchDue(e.panelId))
  // The battery estimate learns what the panel does (battery/model.ts).
  events.on('panelModeChanged', (e) => battery.track(e.panelId, e.at, e.mode, e.onBattery))
  events.on('levelRead', (e) => battery.note(e.panelId, e.at, e.level, e.onBattery))
  events.on('pictureDrawn', (e) => battery.drew(e.panelId))
  events.on('wokenForChange', (e) => battery.sent(e.panelId, e.at))
  // The web UI gets what changed over the WebSocket: a panel after any event about it, or any
  // change to it as stored (added, edited, removed, its rotation or MAC read), and the certificates.
  events.onAny((e) => live.panelEvent(e))
  panels.onChange((id, removed) => (removed ? live.panelRemoved(id) : live.panelChanged(id)))
  certs.onChange(() => live.certificatesChanged())

  return { clock, timings, battery, packages, panelLog, states, events, activity, pictures, renderSpecs, renders, schedulers, playlists, playlistRotation, downloads, urls, screen, wol, device, conversation, status, installer, websocket, live }
}
