import type { AppStatus, PlaylistPosition } from '../api-schemas.js'
import type { Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import { toIso } from '../time.js'
import type { PanelActivity } from './lifecycle/activity.js'
import type { BatteryLog } from './battery/log.js'
import { CODE_VERSION, type AppPackages } from './package/packages.js'
import type { PlaylistRotation } from './playlist/rotation.js'
import type { PanelScreen } from './pictures/panel-screen.js'
import type { PictureLibrary } from './pictures/library.js'
import { pictureOfName, type RenderSpecs } from './pictures/render-specs.js'
import { FILL_OPTIONS } from './render/index.js'
import { MAX_AHEAD_MS, nextOccurrence, PICTURE_TYPES, sameScheduler } from './scheduler/model.js'
import type { SchedulerRepo } from './store/scheduler-repo.js'
import type { PanelStateStore } from './lifecycle/state-store.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'

export interface StatusParts {
  packages: AppPackages
  states: PanelStateStore
  schedulers: SchedulerRepo
  screen: PanelScreen
  /** Where the panel is in each playlist. */
  playlists: PlaylistRotation
  pictures: PictureLibrary
  /** To find the picture behind the render the panel reports as shown. */
  renderSpecs: RenderSpecs
  downloads: UrlPictureRepo
  battery: BatteryLog
  clock: Clock
  /** What the panel is doing now, for the web UI. */
  activity: PanelActivity
}

/** The panel's app as the API shows it (AppStatus): package, state, schedulers, pictures, what shows, battery. */
export class PanelStatus {
  constructor(private readonly p: StatusParts) {}

  of(panel: Panel, now = this.p.clock.now()): AppStatus {
    const { packages, states, schedulers } = this.p
    const pkg = packages.info(panel.id)
    const source = packages.fingerprint(panel)
    let appUrl: string | null = null
    try {
      appUrl = packages.appUrl(panel.id)
    } catch {
      // no public URL yet
    }
    const state = states.get(panel.id)
    const scheduler = schedulers.get(panel.id)
    const { timeline, showing } = this.p.screen.evaluate(panel, state, state.scheduler ?? scheduler, now)
    const pending = state.scheduler !== null && !sameScheduler(state.scheduler, scheduler)
    const downloads = this.p.downloads.downloaded(panel.id)
    const next = pending ? this.p.screen.evaluate(panel, state, scheduler, now).showing : null
    return {
      state,
      package: pkg,
      packageOutdated: source !== null && pkg?.source !== source,
      scheduler,
      schedulerPending: pending,
      nextImageAt: timeline.nextPictureAt === null ? null : toIso(timeline.nextPictureAt),
      nextEntryId: nextOccurrence(scheduler, now, now + MAX_AHEAD_MS, PICTURE_TYPES)?.entry.id ?? null,
      schedulerImages: this.p.pictures.list(panel.id),
      urlPictures: this.p.downloads.list(panel.id),
      playlists: this.p.playlists.list().map(({ id }) => this.playlist(panel.id, id, downloads)),
      showing,
      screen: this.screenOf(panel, state.shown),
      pendingShowing: next && next.file !== showing.file ? next : null,
      activity: this.p.activity.get(panel.id),
      battery: state.battery === null ? null : this.p.battery.estimate(panel.id, state.battery, state.charging === false, scheduler, now),
      appUrl,
      code: CODE_VERSION,
    }
  }

  /** Where the panel is in a playlist, and what it takes of it next. */
  playlist(panelId: string, id: number, downloads = this.p.downloads.downloaded(panelId)): PlaylistPosition {
    return { id, ...this.p.playlists.position(panelId, id), next: this.p.playlists.upcoming(panelId, id, downloads) }
  }

  /**
   * The picture behind the render the panel reports as shown, with its entry's
   * options (the layer over the panel's). A render no longer given (drawn with
   * options since changed) still names its picture: then with the options of
   * an entry showing it, else none of its own, as long as the picture is kept.
   */
  private screenOf(panel: Panel, shown: string | null): AppStatus['screen'] {
    if (!shown) return null
    const spec = this.p.renderSpecs.find(panel.id, shown)
    if (spec) return { fileId: spec.fileId, options: spec.layers[1] ?? {} }
    const fileId = pictureOfName(shown)
    if (!fileId) return null
    const entry = this.p.renderSpecs.shown(panel.id).find((s) => s.fileId === fileId)
    if (entry) return { fileId, options: entry.options }
    if (this.p.pictures.get(panel.id, fileId)) return { fileId, options: {} }
    const isDefault = [true, false].some((portrait) => this.p.pictures.defaultFor(portrait).fileId === fileId)
    return isDefault ? { fileId, options: FILL_OPTIONS } : null
  }

  /** The configured scheduler differs from the one the panel follows: it has a change waiting. */
  schedulerPending(panelId: string): boolean {
    const state = this.p.states.get(panelId)
    return state.scheduler !== null && !sameScheduler(state.scheduler, this.p.schedulers.get(panelId))
  }
}
