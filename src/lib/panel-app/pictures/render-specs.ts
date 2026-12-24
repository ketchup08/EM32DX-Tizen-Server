import { createHash } from 'node:crypto'
import type { Panel, PanelRegistry } from '../../panels/registry.js'
import type { PictureLibrary } from './library.js'
import { FILL_OPTIONS, PIPELINE, type RenderOptions, type RenderValues, resolveValues, type Target } from '../render/index.js'
import { canonical } from '../../canonical.js'
import { readValues } from '../render/values.js'
import type { PanelStateStore } from '../lifecycle/state-store.js'
import type { SchedulerRepo } from '../store/scheduler-repo.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'

/*
 * What a panel's screen may be given (proposal 14, section 6): each picture
 * its schedulers and its playlist show, with the panel's options under the entry's, at both screen sizes, and the defaults. Each render is named
 * by the picture, the size and a hash of the values its target reads, so any
 * change names a new file and the panel draws it again. A name is not parsed:
 * it is looked up among these (RenderCache), and what is not among them is
 * not served, and is pruned (PicturePruner).
 */

export interface ScreenSize {
  width: number
  height: number
}

/** The screen's two sizes: the app's page is 2560x1440, turned to portrait 1440x2560. */
export const SCREEN = { landscape: { width: 2560, height: 1440 }, portrait: { width: 1440, height: 2560 } }

/** Bumped when a task draws differently with the same values: every name changes, so every panel draws its picture again. */
const PIPELINE_REVISION = 1

/** One render: a picture on a screen size, and the layers of values it is rendered with (the panel's, the entry's). */
export interface RenderSpec {
  fileId: string
  size: ScreenSize
  layers: RenderOptions[]
}

/** The render's values for `target`. */
export const valuesOf = (spec: RenderSpec, target: Target): RenderValues => resolveValues(target, ...spec.layers)

/** The render's name for `target` (the panel's copy is what the panel downloads): `<fileId>-<w>x<h>-<hash>`. */
export function renderName(spec: RenderSpec, target: Target = 'panel'): string {
  const read = readValues(PIPELINE, target, valuesOf(spec, target))
  const hash = createHash('sha256').update(canonical({ revision: PIPELINE_REVISION, target, read })).digest('hex').slice(0, 8)
  return `${spec.fileId}-${spec.size.width}x${spec.size.height}-${hash}`
}

/**
 * The picture a render's name is of: its `<fileId>` part. Only to say which
 * picture a panel reports on its screen when its render is no longer given
 * (find() is null); renders are still looked up, never served by this.
 */
export function pictureOfName(name: string): string | null {
  return /^([0-9a-f]{16})-\d+x\d+-[0-9a-f]{8}$/.exec(name)?.[1] ?? null
}

/** How the panel shows `fileId` with an entry's `options` on a screen of `size`: its own options under the entry's. */
export function specOf(panel: Pick<Panel, 'options'>, fileId: string, options: RenderOptions, size: ScreenSize): RenderSpec {
  return { fileId, size, layers: [panel.options, options] }
}

export class RenderSpecs {
  constructor(
    private readonly panels: PanelRegistry,
    private readonly schedulers: SchedulerRepo,
    private readonly playlists: PlaylistRepo,
    private readonly states: PanelStateStore,
    private readonly downloads: UrlPictureRepo,
    private readonly pictures: PictureLibrary,
  ) {}

  /** The pictures the panel shows — its schedulers' (the configured one and the one it follows) and the playlists its entries pick — each with its entry's options; a url entry's is its last download. */
  shown(panelId: string): { fileId: string; options: RenderOptions }[] {
    const downloaded = this.downloads.downloaded(panelId)
    const schedulers = [this.schedulers.get(panelId), this.states.get(panelId).scheduler]
    const picks = schedulers.flatMap((s) => (s?.entries ?? []).filter((e) => e.type === 'playlist').map((e) => e.playlist))
    const entries = [...schedulers.flatMap((s) => s?.entries ?? []), ...this.playlists.entriesFor(picks)]
    return entries
      .flatMap((entry) => {
        const fileId = entry.type === 'url' ? (entry.url && downloaded.get(entry.url)?.fileId) || null : entry.image
        return fileId ? [{ fileId, options: entry.options }] : []
      })
  }

  /** Every render the panel may be given: the pictures shown and, filling the screen, the default for each size. */
  inUse(panelId: string): RenderSpec[] {
    const panel = this.panels.get(panelId)
    if (!panel) return []
    const shown = this.shown(panelId)
    return Object.values(SCREEN).flatMap((size) => [
      ...shown.map((s) => specOf(panel, s.fileId, s.options, size)),
      specOf(panel, this.pictures.defaultFor(size.width < size.height).fileId, FILL_OPTIONS, size),
    ])
  }

  /** The render the panel's copy is named `name`, if it may be given one. */
  find(panelId: string, name: string): RenderSpec | null {
    return this.inUse(panelId).find((spec) => renderName(spec) === name) ?? null
  }
}
