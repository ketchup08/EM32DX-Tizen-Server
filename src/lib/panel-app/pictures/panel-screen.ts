import type { AppState, ImageInfo, Showing } from '../../api-schemas.js'
import type { Panel } from '../../panels/registry.js'
import type { PictureLibrary } from './library.js'
import { FILL_OPTIONS, type RenderOptions } from '../render/index.js'
import { renderName, SCREEN, type ScreenSize, specOf } from './render-specs.js'
import type { Scheduler, SchedulerEntry } from '../scheduler/model.js'
import { pickedPlaylist } from '../playlist/model.js'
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
   * it shows: the picture with its render options and name. It only reads:
   * a playlist shows the picture it took last (advancePlaylist moves it on).
   */
  evaluate(panel: Panel, state: AppState, scheduler: Scheduler, now: number, fresh = false): { timeline: Timeline; showing: Showing } {
    const size = this.size(panel, state)
    const images = new Map(this.pictures.list(panel.id).map((i) => [i.fileId, i]))
    const fallback = this.pictures.defaultFor(size.width < size.height)
    const imageOf = (pick: Current): ImageInfo => (pick.from === 'default' ? fallback : images.get(pick.fileId)!)
    const shownAs = (pick: Current): RenderOptions => (pick.from === 'default' ? FILL_OPTIONS : pick.entry.options)
    const nameOf = (pick: Current): string => renderName(specOf(panel, imageOf(pick).fileId, shownAs(pick), size))
    const downloads = this.downloads.downloaded(panel.id)
    // Each playlist entry shows the playlist it picked (its `playlist` id), or
    // the panel's first when it picked none or one that is gone; every
    // playlist keeps its own cursor, so they go on independently of one another.
    const playlists = this.playlistRotation.list(panel.id)
    const pickOf = (entry: SchedulerEntry): number | null => pickedPlaylist(playlists, entry.playlist)
    const none = { picture: null, options: {} }
    const playlistOf = (entry: SchedulerEntry): { picture: string | null; options: RenderOptions } => {
      const id = pickOf(entry)
      return (id !== null && this.playlistRotation.peek(id, downloads)) || none
    }
    const timeline = evaluate({
      scheduler,
      now,
      fresh,
      shown: state.shown,
      nameOf,
      hasPicture: (fileId) => images.has(fileId),
      downloads,
      playlistOf,
      sleep: this.timings,
    })
    const pick = timeline.current
    return { timeline, showing: { image: imageOf(pick), options: shownAs(pick), from: pick.from, file: nameOf(pick) } }
  }

  /**
   * Moves the playlist on when the current entry is a playlist entry that has
   * come around since the playlist last took a picture (a new occurrence of
   * its cron) — whether the panel woke or merely polled; waking alone does
   * not. The occurrence is the timeline's own (`current.at`): an alarm that
   * rang a little early already counts the entry as come (the early window),
   * so the picture moves on at that wake, not one later. Only the panel's own
   * question calls this (AppConversation.answer), never a read of the status.
   * True when a picture was taken: evaluate again.
   */
  advancePlaylist(panelId: string, timeline: Timeline): boolean {
    const current = timeline.current
    if (current.from !== 'entry' || current.entry.type !== 'playlist') return false
    const playlists = this.playlistRotation.list(panelId)
    const id = pickedPlaylist(playlists, current.entry.playlist)
    const playlist = playlists.find((p) => p.id === id)
    if (!playlist) return false
    if (playlist.lastTakenAt !== null && current.at <= Date.parse(playlist.lastTakenAt)) return false
    return this.playlistRotation.take(playlist.id, this.downloads.downloaded(panelId), current.at) !== null
  }
}

/** The screen stands upright: turned by 90 or 270 degrees, or (rotation unknown) the app's page is taller than wide. */
function portrait(panel: Panel, state: AppState): boolean {
  if (panel.rotation !== null) return panel.rotation === 90 || panel.rotation === 270
  const size = /^(\d+)x(\d+)/.exec(state.screen ?? '')
  return !!size && Number(size[2]) > Number(size[1])
}