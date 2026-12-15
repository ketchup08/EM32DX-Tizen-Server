import type { AppState, ImageInfo, Showing } from '../api-schemas.js'
import type { Panel } from '../panels/registry.js'
import type { PictureLibrary } from './picture-library.js'
import { FILL, type Presentation, presentationOf } from './presentation.js'
import { liftForLux } from './render/index.js'
import { renderName, SCREEN, type ScreenSize } from './render-cache.js'
import type { Scheduler } from './scheduler.js'
import { type Current, evaluate, type Timeline } from './timeline.js'
import type { Timings } from './timings.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'

/*
 * What a panel's screen shows: its size (turned or not), and the scheduler
 * evaluated for it (timeline.ts) as a Showing, the picture with its
 * presentation and render name.
 */

export class PanelScreen {
  constructor(
    private readonly pictures: PictureLibrary,
    private readonly downloads: UrlPictureRepo,
    private readonly timings: Timings['sleep'],
  ) {}

  /** The screen's size: turned to portrait, or as the app's page says while the rotation is not known. */
  size(panel: Panel, state: AppState): ScreenSize {
    return portrait(panel, state) ? SCREEN.portrait : SCREEN.landscape
  }

  /**
   * The scheduler evaluated for the panel at `now` (timeline.ts), and what
   * it shows: the picture with its presentation and render name.
   */
  evaluate(panel: Panel, state: AppState, scheduler: Scheduler, now: number, fresh = false): { timeline: Timeline; showing: Showing } {
    const size = this.size(panel, state)
    const lift = liftForLux(panel.roomLux)
    const images = new Map(this.pictures.list(panel.id).map((i) => [i.fileId, i]))
    const fallback = this.pictures.defaultFor(size.width < size.height)
    const imageOf = (pick: Current): ImageInfo => (pick.from === 'default' ? fallback : images.get(pick.fileId)!)
    const shownAs = (pick: Current): Presentation => (pick.from === 'default' ? FILL : pick.entry)
    const nameOf = (pick: Current): string => renderName(imageOf(pick).fileId, shownAs(pick), size, lift)
    const timeline = evaluate({
      scheduler,
      now,
      fresh,
      shown: state.shown,
      nameOf,
      hasPicture: (fileId) => images.has(fileId),
      downloads: this.downloads.downloaded(panel.id),
      sleep: this.timings,
    })
    const pick = timeline.current
    return { timeline, showing: { image: imageOf(pick), ...presentationOf(shownAs(pick)), from: pick.from, file: nameOf(pick) } }
  }
}

/** The screen stands upright: turned by 90 or 270 degrees, or (rotation unknown) the app's page is taller than wide. */
function portrait(panel: Panel, state: AppState): boolean {
  if (panel.rotation !== null) return panel.rotation === 90 || panel.rotation === 270
  const size = /^(\d+)x(\d+)/.exec(state.screen ?? '')
  return !!size && Number(size[2]) > Number(size[1])
}
