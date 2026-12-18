import type { AppStatus } from '../api-schemas.js'
import type { Clock } from '../clock.js'
import type { Panel } from '../panels/registry.js'
import { toIso } from '../time.js'
import type { PanelActivity } from './lifecycle/activity.js'
import type { BatteryLog } from './battery/log.js'
import { CODE_VERSION, type AppPackages } from './package/packages.js'
import type { PanelScreen } from './pictures/panel-screen.js'
import type { PictureLibrary } from './pictures/library.js'
import { sameScheduler } from './scheduler/model.js'
import type { SchedulerRepo } from './store/scheduler-repo.js'
import type { PanelStateStore } from './lifecycle/state-store.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'

export interface StatusParts {
  packages: AppPackages
  states: PanelStateStore
  schedulers: SchedulerRepo
  screen: PanelScreen
  pictures: PictureLibrary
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
    return {
      state,
      package: pkg,
      packageOutdated: source !== null && pkg?.source !== source,
      scheduler,
      schedulerPending: state.scheduler !== null && !sameScheduler(state.scheduler, scheduler),
      nextImageAt: timeline.nextPictureAt === null ? null : toIso(timeline.nextPictureAt),
      schedulerImages: this.p.pictures.list(panel.id),
      urlPictures: this.p.downloads.list(panel.id),
      showing,
      activity: this.p.activity.get(panel.id),
      battery: state.battery === null ? null : this.p.battery.estimate(panel.id, state.battery, state.charging === false, scheduler, now),
      appUrl,
      code: CODE_VERSION,
    }
  }

  /** The configured scheduler differs from the one the panel follows: it has a change waiting. */
  schedulerPending(panelId: string): boolean {
    const state = this.p.states.get(panelId)
    return state.scheduler !== null && !sameScheduler(state.scheduler, this.p.schedulers.get(panelId))
  }
}
