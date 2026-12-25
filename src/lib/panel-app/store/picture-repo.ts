import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { ImageInfo } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { schedulerImages } from '../../schema.js'
import { panelDir } from '../paths.js'

/*
 * A panel's stored pictures: a row in `scheduler_images` and its file in
 * <panel>/scheduler-images/, always handled together. Saved file first, then
 * row (a file without a row is harmless and overwritten next time; a row
 * without its file would be a picture that cannot be served); deleted row
 * first, then file.
 */

const INFO = {
  fileId: schedulerImages.fileId,
  fileName: schedulerImages.fileName,
  mime: schedulerImages.mime,
  title: schedulerImages.title,
  uploadedAt: schedulerImages.uploadedAt,
}

export class PictureRepo {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  /** The panel's pictures, oldest first. */
  list(panelId: string): ImageInfo[] {
    return this.db.select(INFO).from(schedulerImages).where(eq(schedulerImages.panelId, panelId)).orderBy(asc(schedulerImages.uploadedAt)).all()
  }

  get(panelId: string, fileId: string): ImageInfo | null {
    return this.db.select(INFO).from(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileId, fileId))).get() ?? null
  }

  /** A panel that has the picture; null when none has. */
  holderOf(fileId: string): string | null {
    return this.db.select({ panelId: schedulerImages.panelId }).from(schedulerImages).where(eq(schedulerImages.fileId, fileId)).get()?.panelId ?? null
  }

  byName(panelId: string, fileName: string): ImageInfo | null {
    return this.db.select(INFO).from(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileName, fileName))).get() ?? null
  }

  /** A picture's file; null when it is missing on disk. */
  read(panelId: string, info: ImageInfo): Buffer | null {
    const path = join(this.dir(panelId), info.fileName)
    return existsSync(path) ? readFileSync(path) : null
  }

  /** The file, then its row (the same picture again replaces both). */
  save(panelId: string, info: ImageInfo, data: Uint8Array): void {
    const dir = this.dir(panelId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, info.fileName), data)
    this.db.insert(schedulerImages).values({ panelId, ...info }).onConflictDoUpdate({ target: [schedulerImages.panelId, schedulerImages.fileId], set: info }).run()
  }

  /** The rows, then their files. */
  delete(panelId: string, pictures: ImageInfo[]): void {
    if (!pictures.length) return
    this.db
      .delete(schedulerImages)
      .where(and(eq(schedulerImages.panelId, panelId), inArray(schedulerImages.fileId, pictures.map((p) => p.fileId))))
      .run()
    for (const p of pictures) rmSync(join(this.dir(panelId), p.fileName), { force: true })
  }

  private dir(panelId: string): string {
    return join(panelDir(this.dataDir, panelId), 'scheduler-images')
  }
}
