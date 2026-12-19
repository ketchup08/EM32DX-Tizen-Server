import type { PictureLibrary } from './library.js'
import type { RenderCache } from './render-cache.js'
import type { RenderSpecs } from './render-specs.js'
import type { SchedulerRepo } from '../store/scheduler-repo.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { PanelStateStore } from '../lifecycle/state-store.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'

/**
 * Removes what no scheduler or playlist uses any more: pictures neither the
 * configured scheduler, nor the one the panel still follows, nor the
 * playlists show, url downloads for urls no entry has, and rendered copies
 * the panel is not given any more (RenderSpecs.inUse: also a picture in
 * another presentation, or before its room's light changed). After every
 * change that may leave some unused (the events it follows are wired in
 * panelApp()).
 */
export class PicturePruner {
  constructor(
    private readonly schedulers: SchedulerRepo,
    private readonly playlists: PlaylistRepo,
    private readonly states: PanelStateStore,
    private readonly downloads: UrlPictureRepo,
    private readonly pictures: PictureLibrary,
    private readonly specs: RenderSpecs,
    private readonly renders: RenderCache,
  ) {}

  prune(panelId: string): void {
    const schedulers = [this.schedulers.get(panelId), this.states.get(panelId).scheduler]
    // Downloads for urls no entry has any more go first; their pictures with them.
    const entries = [...schedulers.flatMap((s) => s?.entries ?? []), ...this.playlists.entriesOfPanel(panelId)]
    const urls = new Set(entries.flatMap((e) => (e.type === 'url' && e.url ? [e.url] : [])))
    this.downloads.keepOnly(panelId, urls)
    // What is left shows; renders the panel may be given stay.
    this.pictures.prune(panelId, new Set(this.specs.shown(panelId).map((s) => s.fileId)))
    this.renders.prune(panelId, new Set(this.specs.inUse(panelId).flatMap((spec) => this.renders.filesOf(spec))))
  }
}
