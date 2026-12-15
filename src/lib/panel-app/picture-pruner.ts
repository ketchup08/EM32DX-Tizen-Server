import { eq } from 'drizzle-orm'
import type { Db } from '../db.js'
import { panels } from '../schema.js'
import type { PictureLibrary } from './picture-library.js'
import { presentationOf } from './presentation.js'
import { liftForLux } from './render/index.js'
import type { RenderCache } from './render-cache.js'
import type { SchedulerRepo } from './store/scheduler-repo.js'
import type { PanelStateStore } from './state-store.js'
import type { UrlPictureRepo } from './store/url-picture-repo.js'

/**
 * Removes what no scheduler uses any more: pictures neither the configured
 * scheduler nor the one the panel still follows shows, url downloads for urls
 * no entry has, and rendered copies (also those of a picture in another
 * presentation). After every change that may leave some unused.
 */
export class PicturePruner {
  constructor(
    private readonly db: Db,
    private readonly schedulers: SchedulerRepo,
    private readonly states: PanelStateStore,
    private readonly downloads: UrlPictureRepo,
    private readonly pictures: PictureLibrary,
    private readonly renders: RenderCache,
  ) {}

  prune(panelId: string): void {
    const used = new Set<string>()
    const rendered = new Set<string>()
    const lift = liftForLux(this.db.select({ roomLux: panels.roomLux }).from(panels).where(eq(panels.id, panelId)).get()?.roomLux)
    const schedulers = [this.schedulers.get(panelId), this.states.get(panelId).scheduler]
    // Downloads for urls no entry has any more go first; their pictures with them.
    const urls = new Set(schedulers.flatMap((s) => s?.entries ?? []).flatMap((e) => (e.type === 'url' && e.url ? [e.url] : [])))
    this.downloads.keepOnly(panelId, urls)
    const downloaded = this.downloads.downloaded(panelId)
    for (const entry of schedulers.flatMap((s) => s?.entries ?? [])) {
      // A url entry's picture is its last download.
      const fileId = entry.type === 'url' ? (entry.url && downloaded.get(entry.url)?.fileId) || null : entry.image
      if (!fileId) continue
      used.add(fileId)
      for (const file of this.renders.filesOf(fileId, presentationOf(entry), lift)) rendered.add(file)
    }
    this.pictures.prune(panelId, used)
    this.renders.prune(panelId, rendered)
  }
}
