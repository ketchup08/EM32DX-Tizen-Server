import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { ImageInfo } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { schedulerImages } from '../../schema.js'
import { panelDir, playlistDir } from '../paths.js'

/*
 * The stored pictures: a row in `scheduler_images` and its file, always
 * handled together. A row is owned by one panel (its file in
 * <panel>/scheduler-images/) or by one playlist (its file in
 * playlists/<playlistId>/), never both. Saved file first, then row (a file
 * without a row is harmless and overwritten next time; a row without its file
 * would be a picture that cannot be served); deleted row first, then file.
 *
 * A panel's own pictures are listed/looked up by the panel; a playlist's by
 * the playlist. But a picture a playlist shows is served to any panel that
 * shows the playlist, so looking one up by file id (or the name the panel
 * downloads it under) finds a panel's own first and then any playlist's.
 */

const INFO = {
  id: schedulerImages.id,
  panelId: schedulerImages.panelId,
  playlistId: schedulerImages.playlistId,
  fileId: schedulerImages.fileId,
  fileName: schedulerImages.fileName,
  mime: schedulerImages.mime,
  title: schedulerImages.title,
  uploadedAt: schedulerImages.uploadedAt,
}

/** A picture and where its file is. */
export interface OwnedPicture {
  owner: 'panel' | 'playlist'
  /** The panel id or the playlist id the file is under. */
  ownerId: string
  info: ImageInfo
}

export class PictureRepo {
  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  /** The panel's own pictures, oldest first. */
  list(panelId: string): ImageInfo[] {
    return this.db.select(INFO).from(schedulerImages).where(eq(schedulerImages.panelId, panelId)).orderBy(asc(schedulerImages.uploadedAt)).all()
  }

  /** The playlist's own pictures, oldest first. */
  listPlaylist(playlistId: number): ImageInfo[] {
    return this.db.select(INFO).from(schedulerImages).where(eq(schedulerImages.playlistId, playlistId)).orderBy(asc(schedulerImages.uploadedAt)).all()
  }

  /** A panel's own picture by file id, or null. */
  get(panelId: string, fileId: string): ImageInfo | null {
    return this.db.select(INFO).from(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileId, fileId))).get() ?? null
  }

  /** A playlist's own picture by file id, or null. */
  getPlaylist(playlistId: number, fileId: string): ImageInfo | null {
    return this.db.select(INFO).from(schedulerImages).where(and(eq(schedulerImages.playlistId, playlistId), eq(schedulerImages.fileId, fileId))).get() ?? null
  }

  byName(panelId: string, fileName: string): ImageInfo | null {
    return this.db.select(INFO).from(schedulerImages).where(and(eq(schedulerImages.panelId, panelId), eq(schedulerImages.fileName, fileName))).get() ?? null
  }

  /** A picture by its file id for a panel: its own first, then any playlist's (any panel can show a playlist). Null when there is none. */
  find(panelId: string, fileId: string): OwnedPicture | null {
    const own = this.db
      .select(INFO)
      .from(schedulerImages)
      .where(and(eq(schedulerImages.fileId, fileId), eq(schedulerImages.panelId, panelId)))
      .get()
    if (own) return { owner: 'panel', ownerId: panelId, info: own }
    const row = this.db
      .select(INFO)
      .from(schedulerImages)
      .where(and(eq(schedulerImages.fileId, fileId), isNull(schedulerImages.panelId)))
      .get()
    return row ? { owner: 'playlist', ownerId: String(row.playlistId!), info: row } : null
  }

  /** A picture by its file id anywhere (any panel's own or any playlist's), for a screen that shows a playlist's. */
  findAny(fileId: string): OwnedPicture | null {
    const row = this.db.select(INFO).from(schedulerImages).where(eq(schedulerImages.fileId, fileId)).get()
    if (!row) return null
    return row.panelId !== null ? { owner: 'panel', ownerId: row.panelId, info: row } : { owner: 'playlist', ownerId: String(row.playlistId!), info: row }
  }

  /** A picture by its file name for a panel, the same way (the panel downloads it under its name). */
  findByName(panelId: string, fileName: string): OwnedPicture | null {
    const row = this.db
      .select(INFO)
      .from(schedulerImages)
      .where(and(eq(schedulerImages.fileName, fileName), or(eq(schedulerImages.panelId, panelId), isNull(schedulerImages.panelId))))
      .get()
    if (!row) return null
    return row.panelId === null ? { owner: 'playlist', ownerId: String(row.playlistId!), info: row } : { owner: 'panel', ownerId: panelId, info: row }
  }

  /** A picture's file; null when it is missing on disk. */
  read(panelId: string, info: ImageInfo): Buffer | null {
    return this.readOwner({ owner: 'panel', ownerId: panelId, info })
  }

  readPlaylist(playlistId: number, info: ImageInfo): Buffer | null {
    return this.readOwner({ owner: 'playlist', ownerId: String(playlistId), info })
  }

  /** The file of an owned picture (as find() returned it); null when missing on disk. */
  readOwned(owned: OwnedPicture): Buffer | null {
    return this.readOwner(owned)
  }

  private readOwner({ owner, ownerId, info }: OwnedPicture): Buffer | null {
    const path = join(this.dir(owner, ownerId), info.fileName)
    return existsSync(path) ? readFileSync(path) : null
  }

  private dir(owner: 'panel' | 'playlist', ownerId: string): string {
    return owner === 'panel' ? join(panelDir(this.dataDir, ownerId), 'scheduler-images') : join(playlistDir(this.dataDir, ownerId))
  }

  /** The file, then its row (the same picture again replaces both). */
  save(panelId: string, info: ImageInfo, data: Uint8Array): void {
    this.saveOwner('panel', panelId, info, data)
  }

  savePlaylist(playlistId: number, info: ImageInfo, data: Uint8Array): void {
    this.saveOwner('playlist', String(playlistId), info, data)
  }

  private saveOwner(owner: 'panel' | 'playlist', ownerId: string, info: ImageInfo, data: Uint8Array): void {
    const dir = this.dir(owner, ownerId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, info.fileName), data)
    // The row's owner, and the picture's columns: never an id or the other owner.
    const row = { fileId: info.fileId, fileName: info.fileName, mime: info.mime, title: info.title, uploadedAt: info.uploadedAt }
    this.db
      .insert(schedulerImages)
      .values(owner === 'panel' ? { panelId: ownerId, ...row } : { playlistId: Number(ownerId), ...row })
      .onConflictDoUpdate({ target: [owner === 'panel' ? schedulerImages.panelId : schedulerImages.playlistId, schedulerImages.fileId], set: row })
      .run()
  }

  /** The rows, then their files. */
  delete(panelId: string, pictures: ImageInfo[]): void {
    this.deleteOwner('panel', panelId, pictures)
  }

  deletePlaylist(playlistId: number, pictures: ImageInfo[]): void {
    this.deleteOwner('playlist', String(playlistId), pictures)
  }

  private deleteOwner(owner: 'panel' | 'playlist', ownerId: string, pictures: ImageInfo[]): void {
    if (!pictures.length) return
    this.db
      .delete(schedulerImages)
      .where(owner === 'panel' ? and(eq(schedulerImages.panelId, ownerId), inArray(schedulerImages.fileId, pictures.map((p) => p.fileId))) : and(eq(schedulerImages.playlistId, Number(ownerId)), inArray(schedulerImages.fileId, pictures.map((p) => p.fileId))))
      .run()
    for (const p of pictures) rmSync(join(this.dir(owner, ownerId), p.fileName), { force: true })
  }
}