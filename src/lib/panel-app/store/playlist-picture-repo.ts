import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { asc, eq, inArray } from 'drizzle-orm'
import type { ImageInfo } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { playlistImages } from '../../schema.js'
import { panelDir, playlistsDir } from '../paths.js'

/*
 * The playlists' stored pictures, shared by all panels: a row in
 * `playlist_images` and its file in playlists/images/, handled together as a
 * panel's are (PictureRepo).
 */

export class PlaylistPictureRepo {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  /** The pictures, oldest first. */
  list(): ImageInfo[] {
    return this.db.select().from(playlistImages).orderBy(asc(playlistImages.uploadedAt)).all()
  }

  get(fileId: string): ImageInfo | null {
    return this.db.select().from(playlistImages).where(eq(playlistImages.fileId, fileId)).get() ?? null
  }

  byName(fileName: string): ImageInfo | null {
    return this.db.select().from(playlistImages).where(eq(playlistImages.fileName, fileName)).get() ?? null
  }

  /** A picture's file; null when it is missing on disk. */
  read(info: ImageInfo): Buffer | null {
    const path = join(this.dir(), info.fileName)
    return existsSync(path) ? readFileSync(path) : null
  }

  /** The file, then its row (the same picture again replaces both). */
  save(info: ImageInfo, data: Uint8Array): void {
    mkdirSync(this.dir(), { recursive: true })
    writeFileSync(join(this.dir(), info.fileName), data)
    this.db.insert(playlistImages).values(info).onConflictDoUpdate({ target: playlistImages.fileId, set: info }).run()
  }

  /** The rows, then their files. */
  delete(pictures: ImageInfo[]): void {
    if (!pictures.length) return
    this.db.delete(playlistImages).where(inArray(playlistImages.fileId, pictures.map((p) => p.fileId))).run()
    for (const p of pictures) rmSync(join(this.dir(), p.fileName), { force: true })
  }

  /**
   * The files of pictures that came from a panel's own playlists (migration
   * 0001, which can move rows but no files), copied from that panel's folder.
   * Once, at the server's start, before anything is pruned there. A file is
   * named by its content, so whichever panel has it, it is the same picture.
   */
  adopt(): void {
    const missing = this.list().filter((p) => !existsSync(join(this.dir(), p.fileName)))
    const panels = join(this.dataDir, 'panels')
    if (!missing.length || !existsSync(panels)) return
    const folders = readdirSync(panels).map((id) => join(panelDir(this.dataDir, id), 'scheduler-images'))
    mkdirSync(this.dir(), { recursive: true })
    for (const { fileName } of missing) {
      const from = folders.map((dir) => join(dir, fileName)).find((path) => existsSync(path))
      if (from) copyFileSync(from, join(this.dir(), fileName))
    }
  }

  private dir(): string {
    return join(playlistsDir(this.dataDir), 'images')
  }
}
