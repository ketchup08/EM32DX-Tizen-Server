import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { checkImage } from './image-file.js'
import { panelDir, playlistsDir } from '../paths.js'
import type { PictureLibrary } from './library.js'
import { render, type RenderOptions, type Target } from '../render/index.js'
import { renderName, type RenderSpec, type RenderSpecs, type ScreenSize, valuesOf } from './render-specs.js'

/*
 * The pictures as laid out for the screen (render/), made the first time
 * they are asked for and kept in <panel>/rendered/ as <name>.jpg: the
 * panel's copy, what it downloads, and the web UI's view (each target's
 * render has a name of its own, render-specs.ts). The web UI's previews of
 * the playlists' pictures, for no panel (null in a panel's place), are in
 * playlists/rendered/.
 */

/** The widest preview the web UI asks for. */
const MAX_PREVIEW_WIDTH = 1280
/** The narrowest preview the server makes: below it, the request is raised rather than refused (the route's own schema stops at 16). */
const MIN_PREVIEW_WIDTH = 16

/** The width a preview is made at: its request, inside the range the server allows. */
function previewWidth(width: number): number {
  return Math.max(MIN_PREVIEW_WIDTH, Math.min(MAX_PREVIEW_WIDTH, Math.round(width)))
}

export class RenderCache {
  constructor(
    private readonly dataDir: string,
    private readonly pictures: PictureLibrary,
    private readonly specs: RenderSpecs,
  ) {}

  /**
   * A rendered picture by its name (`showing.file`, the panel's copy's
   * name), made the first time it is asked for and kept: by default the
   * panel's copy, what it downloads; `view` for the web UI. Null for a name
   * the panel is not given (RenderSpecs.inUse).
   */
  async rendered(panelId: string, name: string, { target = 'panel' }: { target?: Target } = {}): Promise<Buffer | null> {
    const spec = this.specs.find(panelId, name)
    return spec && this.made(panelId, spec, target)
  }

  /**
   * A preview, `width` pixels wide, of a picture on a screen of `size` with
   * `layers` of options (the panel's, the entry's, the request's): a stored
   * one by its file id, or new data not stored. As the web UI shows it, or
   * (`target` panel) as the panel gets it.
   */
  async preview(
    panelId: string | null,
    size: ScreenSize,
    picture: string | Uint8Array,
    layers: RenderOptions[],
    width: number,
    target: Target = 'view',
  ): Promise<Buffer | null> {
    let full: Buffer | null
    if (typeof picture === 'string') {
      full = await this.made(panelId, { fileId: picture, size, layers }, target)
    } else {
      checkImage(picture)
      full = await render(picture, target, size, valuesOf({ fileId: '', size, layers }, target))
    }
    if (!full) return null
    const w = previewWidth(width)
    return sharp(full).resize({ width: w }).jpeg({ quality: 85 }).toBuffer()
  }

  /**
   * The strong ETag of a preview: the render's name — which carries the pipeline
   * revision, the target and the values that target reads, so a new pipeline or
   * options is a new name — the width it is made at, and the version the URL
   * asked for, so a stale version is a different entry and never 304s to the
   * bytes of a newer render. Null when the panel (or the playlists, for null)
   * has no such picture: nothing to cache.
   */
  previewEtag(
    panelId: string | null,
    size: ScreenSize,
    picture: string,
    layers: RenderOptions[],
    width: number,
    target: Target,
    version: string | null,
  ): string | null {
    if (!this.pictures.has(panelId, picture)) return null
    const spec: RenderSpec = { fileId: picture, size, layers }
    return `"${renderName(spec, target)}-${previewWidth(width)}-${version ?? 'none'}"`
  }

  /** The files of a render, for both targets: the panel's copy and the view. */
  filesOf(spec: RenderSpec): string[] {
    return [`${renderName(spec, 'panel')}.jpg`, `${renderName(spec, 'view')}.jpg`]
  }

  /** The rendered files not in `keep` (see filesOf) go. */
  prune(panelId: string | null, keep: ReadonlySet<string>): void {
    const dir = this.dir(panelId)
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) if (!keep.has(name)) rmSync(join(dir, name), { force: true })
  }

  /** The render for `target`, from the cache or made now and kept; null when the picture is not the panel's. */
  private async made(panelId: string | null, spec: RenderSpec, target: Target): Promise<Buffer | null> {
    const source = this.pictures.source(panelId, spec.fileId)
    if (!source) return null
    const dir = this.dir(panelId)
    const path = join(dir, `${renderName(spec, target)}.jpg`)
    if (existsSync(path)) return readFileSync(path)
    const jpeg = await render(source, target, spec.size, valuesOf(spec, target))
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${path}.tmp`, jpeg)
    renameSync(`${path}.tmp`, path)
    return jpeg
  }

  private dir(panelId: string | null): string {
    return join(panelId === null ? playlistsDir(this.dataDir) : panelDir(this.dataDir, panelId), 'rendered')
  }
}
