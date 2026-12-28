import welcomePortraitPng from '../../../../panel-app/welcome-portrait.png?inline'
import welcomePng from '../../../../panel-app/welcome.png?inline'
import type { ImageInfo } from '../../api-schemas.js'
import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import { type CheckedImage, dataUrlBytes, fileIdOf } from './image-file.js'
import type { PictureRepo } from '../store/picture-repo.js'
import type { PlaylistPictureRepo } from '../store/playlist-picture-repo.js'

/*
 * A panel's pictures as uploaded or downloaded (stored by PictureRepo), and
 * the built-in default pictures, served like the others; and the playlists'
 * pictures, shared by all panels (PlaylistPictureRepo): their owner is null
 * here, in a panel's place. A panel finds its own pictures and the
 * playlists'. Which ones are still in use is the scheduler's, or the
 * playlists', to say (prune).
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
    private readonly repo: PictureRepo,
    private readonly playlists: PlaylistPictureRepo,
    private readonly clock: Clock,
  ) {}

  /** The default picture for a screen standing upright or not. */
  defaultFor(portrait: boolean): ImageInfo {
    return DEFAULTS[portrait ? 'portrait' : 'landscape'].info
  }

  /** The panel's own pictures, or the playlists' (null), oldest first. */
  list(owner: string | null): ImageInfo[] {
    return owner === null ? this.playlists.list() : this.repo.list(owner)
  }

  /** A picture the panel can show: its own, or a playlist's. */
  get(panelId: string, fileId: string): ImageInfo | null {
    return this.repo.get(panelId, fileId) ?? this.playlists.get(fileId)
  }

  /** A checked picture for an image entry: the panel's, or a playlist's (null). */
  store(owner: string | null, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const info: ImageInfo = { fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: toIso(this.clock.now()) }
    if (owner === null) this.playlists.save(info, data)
    else this.repo.save(owner, info, data)
    return info
  }

  /** One of the panel's or playlists' pictures (or a default one) by its file name: what the panel downloads and the web UI shows. */
  file(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileName === fileName) return { data: d.data, mime: d.info.mime }
    const own = this.repo.byName(panelId, fileName)
    const info = own ?? this.playlists.byName(fileName)
    const data = own ? this.repo.read(panelId, own) : info && this.playlists.read(info)
    return info && data ? { data, mime: info.mime } : null
  }

  /** A picture as uploaded, by its file id (see original). */
  source(owner: string | null, fileId: string): Buffer | null {
    return this.original(owner, fileId)?.data ?? null
  }

  /**
   * Whether the panel (or the playlists, for null) has a picture by its file id,
   * without reading it: what a preview's ETag may be promised for. The same
   * lookup `original` makes, only the bytes are left out.
   */
  has(owner: string | null, fileId: string): boolean {
    if (Object.values(DEFAULTS).some((d) => d.info.fileId === fileId)) return true
    const holder = owner ?? this.repo.holderOf(fileId)
    return (holder !== null && this.repo.get(holder, fileId) !== null) || this.playlists.get(fileId) !== null
  }

  /**
   * A picture as uploaded, by its file id, with its type: the panel's, a
   * playlist's or a default one. For the playlists (null) also a panel's,
   * whichever has it: a playlist's url picture is stored with the panels that
   * downloaded it (a file id is of its content: the same picture everywhere).
   */
  original(owner: string | null, fileId: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return { data: d.data, mime: d.info.mime }
    const holder = owner ?? this.repo.holderOf(fileId)
    const own = holder === null ? null : this.repo.get(holder, fileId)
    const info = own ?? this.playlists.get(fileId)
    const data = own ? this.repo.read(holder!, own) : info && this.playlists.read(info)
    return info && data ? { data, mime: info.mime } : null
  }

  /** The panel's own pictures, or the playlists' (null), not in `used` go, rows and files. */
  prune(owner: string | null, used: ReadonlySet<string>): void {
    const unused = this.list(owner).filter((p) => !used.has(p.fileId))
    if (owner === null) this.playlists.delete(unused)
    else this.repo.delete(owner, unused)
  }
}

function defaultPicture(data: Buffer): { data: Buffer; info: ImageInfo } {
  const fileId = fileIdOf(data)
  return { data, info: { fileId, fileName: `${fileId}.png`, mime: 'image/png', title: DEFAULT_IMAGE_TITLE, uploadedAt: '' } }
}
