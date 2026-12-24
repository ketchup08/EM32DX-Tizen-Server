import welcomePortraitPng from '../../../../panel-app/welcome-portrait.png?inline'
import welcomePng from '../../../../panel-app/welcome.png?inline'
import type { ImageInfo } from '../../api-schemas.js'
import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import { type CheckedImage, dataUrlBytes, fileIdOf } from './image-file.js'
import type { PictureRepo, OwnedPicture } from '../store/picture-repo.js'

/*
 * A panel's pictures as uploaded or downloaded (stored by PictureRepo), and
 * the built-in default pictures, served like the others. Which ones are
 * still in use is the scheduler's to say (prune). A playlist's pictures are
 * stored in the playlist's own folder (PictureRepo.savePlaylist) but served
 * to any panel that shows the playlist: `file`/`source`/`original` take a
 * panel, use its own pictures first and then any playlist's.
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

/** A picture sent with a scheduler or a playlist. */
export interface NewPicture {
  data: Uint8Array
  title?: string
}

export class PictureLibrary {
  constructor(
    private readonly repo: PictureRepo,
    private readonly clock: Clock,
  ) {}

  /** The default picture for a screen standing upright or not. */
  defaultFor(portrait: boolean): ImageInfo {
    return DEFAULTS[portrait ? 'portrait' : 'landscape'].info
  }

  /** The panel's own pictures, oldest first. */
  list(panelId: string): ImageInfo[] {
    return this.repo.list(panelId)
  }

  /** A playlist's own pictures, oldest first. */
  listPlaylist(playlistId: number): ImageInfo[] {
    return this.repo.listPlaylist(playlistId)
  }

  get(panelId: string, fileId: string): ImageInfo | null {
    return this.repo.find(panelId, fileId)?.info ?? null
  }

  getPlaylist(playlistId: number, fileId: string): ImageInfo | null {
    return this.repo.getPlaylist(playlistId, fileId)
  }

  /** A picture by file id anywhere (a panel's own or any playlist's): what a panel's screen shows when a playlist entry is current. */
  getAny(fileId: string): ImageInfo | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return d.info
    const owned = this.repo.findAny(fileId)
    return owned ? owned.info : null
  }

  /** A picture by its file id for a panel: its own, or any playlist's. */
  find(panelId: string, fileId: string): OwnedPicture | null {
    return this.repo.find(panelId, fileId)
  }

  /** A checked picture for an image entry of a panel. */
  store(panelId: string, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const info: ImageInfo = { id: 0, playlistId: null, fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: toIso(this.clock.now()) }
    this.repo.save(panelId, info, data)
    return info
  }

  /** A checked picture for an image entry of a playlist: the file goes to playlists/<playlistId>/. */
  storePlaylist(playlistId: number, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const info: ImageInfo = { id: 0, playlistId: null, fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: toIso(this.clock.now()) }
    this.repo.savePlaylist(playlistId, info, data)
    return info
  }

  /** One of the panel's pictures (or a default one) by its file name: what the panel downloads and the web UI shows. */
  file(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileName === fileName) return { data: d.data, mime: d.info.mime }
    const owned = this.repo.findByName(panelId, fileName)
    if (!owned) return null
    const data = this.repo.readOwned(owned)
    return data ? { data, mime: owned.info.mime } : null
  }

  /** One of the panel's pictures (or a default one) by its file id, including a playlist's. */
  source(panelId: string, fileId: string): Buffer | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return d.data
    const owned = this.repo.find(panelId, fileId)
    return owned && this.repo.readOwned(owned)
  }

  /** One of the panel's pictures as uploaded (or a default one), by its file id, with its type: for the web UI's crop. */
  original(panelId: string, fileId: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return { data: d.data, mime: d.info.mime }
    const owned = this.repo.find(panelId, fileId)
    if (!owned) return null
    const data = this.repo.readOwned(owned)
    return data ? { data, mime: owned.info.mime } : null
  }

  /** The panel's own pictures not in `used` go, rows and files. */
  prune(panelId: string, used: ReadonlySet<string>): void {
    this.repo.delete(panelId, this.repo.list(panelId).filter((p) => !used.has(p.fileId)))
  }

  /** A playlist's own pictures not in `used` (its entries' images) go, rows and files. */
  prunePlaylist(playlistId: number, used: ReadonlySet<string>): void {
    this.repo.deletePlaylist(playlistId, this.repo.listPlaylist(playlistId).filter((p) => !used.has(p.fileId)))
  }
}

function defaultPicture(data: Buffer): { data: Buffer; info: ImageInfo } {
  const fileId = fileIdOf(data)
  return { data, info: { id: 0, playlistId: null, fileId, fileName: `${fileId}.png`, mime: 'image/png', title: DEFAULT_IMAGE_TITLE, uploadedAt: '' } }
}