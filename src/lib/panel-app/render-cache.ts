import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { checkImage } from './image-file.js'
import { panelDir } from './paths.js'
import type { PictureLibrary } from './picture-library.js'
import { parsePresentationKey, type Presentation, presentationKey } from './presentation.js'
import { liftForLux, renderPicture, type Target } from './render/index.js'

/*
 * The pictures as laid out for the screen (render/), made the first time
 * they are asked for and kept in <panel>/rendered/: the panel's copy, what it
 * downloads, and the web UI's view of it.
 */

export interface ScreenSize {
  width: number
  height: number
}

/** The screen's two sizes: the app's page is 2560x1440, turned to portrait 1440x2560. */
export const SCREEN = { landscape: { width: 2560, height: 1440 }, portrait: { width: 1440, height: 2560 } }
/** A rendered picture's name: picture, presentation, screen size and the room's lift (see renderName). */
const RENDER_NAME = /^([0-9a-f]{16})-(fill|mat-[a-z]+-\d+(?:\.\d)?)-(\d+)x(\d+)(?:-lift(\d+(?:\.\d+)?))?$/
/** The widest preview the web UI asks for. */
const MAX_PREVIEW_WIDTH = 1280

/**
 * A rendered picture's name: the picture, its presentation, the screen size
 * and the room's lift for the panel when there is one. The panel takes it as
 * the picture's file id, so any change is drawn.
 */
export function renderName(fileId: string, presentation: Presentation, size: ScreenSize, lift = 0): string {
  return `${fileId}-${presentationKey(presentation)}-${size.width}x${size.height}${lift > 0 ? `-lift${lift}` : ''}`
}

/** A rendered picture's file in the cache: the panel's copy apart from the web UI's view. */
function renderFile(name: string, target: Target): string {
  return target === 'panel' ? `${name}.panel.jpg` : `${name}.jpg`
}

export class RenderCache {
  constructor(
    private readonly dataDir: string,
    private readonly pictures: PictureLibrary,
    /** The light at the panel (its copy is lifted for it), null when not said. */
    private readonly roomLux: (panelId: string) => number | null,
  ) {}

  /**
   * A rendered picture by its name (`showing.file`, see renderName), made
   * the first time it is asked for and kept: by default the panel's copy,
   * what it downloads; `view` for the web UI. Null for a name that is not
   * one of the panel's pictures, or (the panel's copy) whose lift is not the
   * one for the panel's room now.
   */
  async rendered(panelId: string, name: string, { target = 'panel' }: { target?: Target } = {}): Promise<Buffer | null> {
    const m = RENDER_NAME.exec(name)
    const presentation = m && parsePresentationKey(m[2]!)
    const size = m && Object.values(SCREEN).find((s) => s.width === Number(m[3]) && s.height === Number(m[4]))
    const roomLux = target === 'panel' ? this.roomLux(panelId) : null
    const liftAsNamed = target !== 'panel' || Number(m?.[5] ?? 0) === liftForLux(roomLux)
    const source = m && presentation && size && liftAsNamed && this.pictures.source(panelId, m[1]!)
    if (!source) return null
    const dir = this.dir(panelId)
    const path = join(dir, renderFile(name, target))
    if (existsSync(path)) return readFileSync(path)
    const jpeg = await renderPicture(source, presentation, size.width, size.height, { target, roomLux })
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${path}.tmp`, jpeg)
    renameSync(`${path}.tmp`, path)
    return jpeg
  }

  /**
   * A preview, `width` pixels wide, of a picture as the panel would show it
   * on a screen of `size`: a stored one by its file id, or new data not stored.
   */
  async preview(panelId: string, size: ScreenSize, picture: string | Uint8Array, presentation: Presentation, width: number): Promise<Buffer | null> {
    let full: Buffer | null
    if (typeof picture === 'string') {
      full = await this.rendered(panelId, renderName(picture, presentation, size), { target: 'view' })
    } else {
      checkImage(picture)
      full = await renderPicture(picture, presentation, size.width, size.height, { target: 'view' })
    }
    if (!full) return null
    const w = Math.max(16, Math.min(MAX_PREVIEW_WIDTH, Math.round(width)))
    return sharp(full).resize({ width: w }).jpeg({ quality: 85 }).toBuffer()
  }

  /** The files of a picture in a presentation, for both screen sizes: the panel's copy (with the room's lift) and the view. */
  filesOf(fileId: string, presentation: Presentation, lift: number): string[] {
    return Object.values(SCREEN).flatMap((size) => [renderFile(renderName(fileId, presentation, size, lift), 'panel'), renderFile(renderName(fileId, presentation, size), 'view')])
  }

  /** The rendered files not in `keep` (see filesOf) go. */
  prune(panelId: string, keep: ReadonlySet<string>): void {
    const dir = this.dir(panelId)
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) if (!keep.has(name)) rmSync(join(dir, name), { force: true })
  }

  private dir(panelId: string): string {
    return join(panelDir(this.dataDir, panelId), 'rendered')
  }
}
