import type { AppState, ImageInfo, Showing } from '../../api-schemas.js'
import type { Panel } from '../../panels/registry.js'
import type { PictureLibrary } from './library.js'
import { FILL_OPTIONS, type RenderOptions } from '../render/index.js'
import { renderName, SCREEN, type ScreenSize, specOf } from './render-specs.js'
import type { Scheduler } from '../scheduler/model.js'
import { lastOccurrence } from '../scheduler/model.js'
import { type Current, evaluate, type Timeline } from '../scheduler/timeline.js'
import type { Timings } from '../timings.js'
import type { PlaylistRotation } from '../playlist/rotation.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'

/*
 * What a panel's screen shows: its size (turned or not), and the scheduler
 * evaluated for it (timeline.ts) as a Showing, the picture with its
 * render options and name. A playlist entry in the scheduler shows the
 * playlist: its next picture is taken when that entry comes around
 * (playlist/rotation.ts) — not on waking alone; other questions keep it
 * showing.
 */

export class PanelScreen {
  constructor(
    private readonly pictures: PictureLibrary,
    private readonly downloads: UrlPictureRepo,
    private readonly playlistRotation: PlaylistRotation,
    private readonly timings: Timings['sleep'],
  ) {}

  /** The screen's size: turned to portrait, or as the app's page says while the rotation is not known. */
  size(panel: Panel, state: AppState): ScreenSize {
    return portrait(panel, state) ? SCREEN.portrait : SCREEN.landscape
  }

  /**
   * The scheduler evaluated for the panel at `now` (timeline.ts), and what
   * it shows: the picture with its render options and name.
   */
  evaluate(panel: Panel, state: AppState, scheduler: Scheduler, now: number, fresh = false): { timeline: Timeline; showing: Showing } {
    const size = this.size(panel, state)
    const images = new Map(this.pictures.list(panel.id).map((i) => [i.fileId, i]))
    const fallback = this.pictures.defaultFor(size.width < size.height)
    const imageOf = (pick: Current): ImageInfo => (pick.from === 'default' ? fallback : images.get(pick.fileId)!)
    const shownAs = (pick: Current): RenderOptions => (pick.from === 'default' ? FILL_OPTIONS : pick.entry.options)
    const nameOf = (pick: Current): string => renderName(specOf(panel, imageOf(pick).fileId, shownAs(pick), size))
    const downloads = this.downloads.downloaded(panel.id)
    const withPlaylist = (playlist: { picture: string | null; options: RenderOptions }) =>
      evaluate({
        scheduler,
        now,
        fresh,
        shown: state.shown,
        nameOf,
        hasPicture: (fileId) => images.has(fileId),
        downloads,
        playlist,
        sleep: this.timings,
      })
    // A playlist entry shows the playlist's picture, and advances only when the
    // playlist entry itself has come around — a new occurrence since the last
    // take — whether the panel woke or merely polled. Waking alone does not:
    // the picture changes with the scheduler event, not with the panel waking.
    let playlist = this.playlistRotation.peek(panel.id, downloads) ?? { picture: null, options: {} }
    let timeline = withPlaylist(playlist)
    const current = timeline.current
    if (current.from !== 'default' && current.entry.type === 'playlist') {
      const came = lastOccurrence(scheduler, now, 0, ['playlist'])
      const takenAt = this.playlistRotation.state(panel.id).lastTakenAt
      if (came && (takenAt === null || came.at > Date.parse(takenAt))) {
        const taken = this.playlistRotation.take(panel.id, downloads, came.at)
        if (taken) {
          playlist = { picture: taken.picture, options: taken.entry.options }
          timeline = withPlaylist(playlist)
        }
      }
    }
    const pick = timeline.current
    return { timeline, showing: { image: imageOf(pick), options: shownAs(pick), from: pick.from, file: nameOf(pick) } }
  }
}

/** The screen stands upright: turned by 90 or 270 degrees, or (rotation unknown) the app's page is taller than wide. */
function portrait(panel: Panel, state: AppState): boolean {
  if (panel.rotation !== null) return panel.rotation === 90 || panel.rotation === 270
  const size = /^(\d+)x(\d+)/.exec(state.screen ?? '')
  return !!size && Number(size[2]) > Number(size[1])
}