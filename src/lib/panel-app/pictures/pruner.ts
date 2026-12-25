import type { PictureLibrary } from './library.js'
import type { RenderCache } from './render-cache.js'
import type { RenderSpecs } from './render-specs.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'

/**
 * Removes what no scheduler or playlist uses any more. For a panel: pictures
 * of its own neither the configured scheduler nor the one it still follows
 * shows, url downloads for urls neither these nor the playlists they pick
 * have, and rendered copies the panel is not given any more
 * (RenderSpecs.inUse: also a picture in another presentation, or before its
 * room's light changed). For the playlists: their pictures no entry of theirs
 * shows, and the web UI's previews of them. After every change that may leave
 * some unused (the events it follows are wired in panelApp()).
 */
export class PicturePruner {
  constructor(
    private readonly playlists: PlaylistRepo,
    private readonly downloads: UrlPictureRepo,
    private readonly pictures: PictureLibrary,
    private readonly specs: RenderSpecs,
    private readonly renders: RenderCache,
  ) {}

  /** The panel's own; the playlists' pictures are not touched. */
  prune(panelId: string): void {
    // Downloads for urls no entry has any more go first; their pictures with them.
    const urls = new Set(this.specs.entries(panelId).flatMap((e) => (e.type === 'url' && e.url ? [e.url] : [])))
    this.downloads.keepOnly(panelId, urls)
    // What is left is needed; renders the panel may be given stay.
    this.pictures.prune(panelId, this.specs.stored(panelId))
    this.renders.prune(panelId, new Set(this.specs.inUse(panelId).flatMap((spec) => this.renders.filesOf(spec))))
  }

  /** The playlists' own. */
  prunePlaylists(): void {
    this.pictures.prune(null, new Set(this.playlists.allEntries().flatMap((e) => (e.image ? [e.image] : []))))
    this.renders.prune(null, new Set(this.specs.ofPlaylists().flatMap((spec) => this.renders.filesOf(spec))))
  }
}
