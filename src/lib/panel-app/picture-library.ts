import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { and, asc, eq } from 'drizzle-orm'
import welcomePortraitPng from '../../../panel-app/welcome-portrait.png?inline'
import welcomePng from '../../../panel-app/welcome.png?inline'
import type { ImageInfo } from '../api-schemas.js'
import type { Clock } from '../clock.js'
import type { Db } from '../db.js'
import { schedulerImages } from '../schema.js'
import { toIso } from '../time.js'
import { type CheckedImage, dataUrlBytes, fileIdOf } from './image-file.js'
import { panelDir } from './paths.js'

/*
 * A panel's pictures as uploaded or downloaded (`scheduler_images`, files in
 * <panel>/scheduler-images/), and the built-in default pictures. Which ones
 * are still in use is the scheduler's to say (prune).
 */

/**
 * What a panel shows until a picture comes (no `now` entry, no image entry
 * that has come yet): built in, one for each shape of the screen, and served
 * like any other picture. It never holds back a picture of the scheduler.
 */
export const DEFAULT_IMAGE_TITLE = 'App connected'
const DEFAULTS = {
  landscape: defaultPicture(dataUrlBytes(welcomePng)),
  portrait: defaultPicture(dataUrlBytes(welcomePortraitPng)),
}

/** A picture sent with a scheduler. */
export interface NewPicture {
  data: Uint8Array
  title?: string
}

export class PictureLibrary {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly clock: Clock,
    private readonly log: (panelId: string, message: string) => void,
  ) {}

  /** The default picture for a screen standing upright or not. */
  defaultFor(portrait: boolean): ImageInfo {
    return DEFAULTS[portrait ? 'portrait' : 'landscape'].info
  }

  /** The panel's pictures, oldest first. */
  list(panelId: string): ImageInfo[] {
    return this.db
      .select({
        fileId: schedulerImages.fileId,
        fileName: schedulerImages.fileName,
        mime: schedulerImages.mime,
        title: schedulerImages.title,
        uploadedAt: schedulerImages.uploadedAt,
      })
      .from(schedulerImages)
      .where(eq(schedulerImages.panelId, panelId))
      .orderBy(asc(schedulerImages.uploadedAt))
      .all()
  }

  get(panelId: string, fileId: string): ImageInfo | null {
    return this.list(panelId).find((i) => i.fileId === fileId) ?? null
  }

  /** A checked picture for an image entry. */
  store(panelId: string, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const dir = this.dir(panelId)
    mkdirSync(dir, { recursive: true })
    const info: ImageInfo = { fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: toIso(this.clock.now()) }
    writeFileSync(join(dir, info.fileName), data)
    this.db.insert(schedulerImages).values({ panelId, ...info }).onConflictDoUpdate({ target: [schedulerImages.panelId, schedulerImages.fileId], set: info }).run()
    return info
  }

  /** One of the panel's pictures (or a default one) by its file name: what the panel downloads and the web UI shows. */
  file(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileName === fileName) return { data: d.data, mime: d.info.mime }
    const info = this.list(panelId).find((i) => i.fileName === fileName)
    if (!info) return null
    const path = join(this.dir(panelId), info.fileName)
    return existsSync(path) ? { data: readFileSync(path), mime: info.mime } : null
  }

  /** One of the panel's pictures as uploaded (or a default one), by its file id. */
  source(panelId: string, fileId: string): Buffer | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return d.data
    const info = this.get(panelId, fileId)
    return info ? (this.file(panelId, info.fileName)?.data ?? null) : null
  }

  /** The pictures not in `used` go, rows and files. */
  prune(panelId: string, used: ReadonlySet<string>): void {
    for (const image of this.list(panelId)) {
      if (used.has(image.fileId)) continue
      this.db.delete(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileId, image.fileId))).run()
      rmSync(join(this.dir(panelId), image.fileName), { force: true })
    }
  }

  /**
   * A picture set by hand before it became the scheduler's `now` entry
   * (migration 0008) may still be in images/: moved to scheduler-images/,
   * once at start (createContext). Files in images/ that are no scheduler
   * picture are left where they are.
   */
  moveLegacy(): void {
    const root = join(this.dataDir, 'panels')
    if (!existsSync(root)) return
    for (const panelId of readdirSync(root)) {
      const legacy = join(root, panelId, 'images')
      if (!existsSync(legacy)) continue
      const dir = this.dir(panelId)
      for (const info of this.list(panelId)) {
        const from = join(legacy, info.fileName)
        const to = join(dir, info.fileName)
        if (!existsSync(from) || existsSync(to)) continue
        mkdirSync(dir, { recursive: true })
        renameSync(from, to)
        this.log(panelId, `moved picture ${info.fileName} from images/ to scheduler-images/`)
      }
    }
  }

  private dir(panelId: string): string {
    return join(panelDir(this.dataDir, panelId), 'scheduler-images')
  }
}

function defaultPicture(data: Buffer): { data: Buffer; info: ImageInfo } {
  const fileId = fileIdOf(data)
  return { data, info: { fileId, fileName: `${fileId}.png`, mime: 'image/png', title: DEFAULT_IMAGE_TITLE, uploadedAt: '' } }
}
