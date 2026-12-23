import welcomePortraitPng from '../../../../panel-app/welcome-portrait.png?inline'
import welcomePng from '../../../../panel-app/welcome.png?inline'
import type { ImageInfo } from '../../api-schemas.js'
import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import { type CheckedImage, dataUrlBytes, fileIdOf } from './image-file.js'
import type { PictureRepo } from '../store/picture-repo.js'

/*
 * A panel's pictures as uploaded or downloaded (stored by PictureRepo), and
 * the built-in default pictures, served like the others. Which ones are
 * still in use is the scheduler's to say (prune).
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
    private readonly clock: Clock,
  ) {}

  /** The default picture for a screen standing upright or not. */
  defaultFor(portrait: boolean): ImageInfo {
    return DEFAULTS[portrait ? 'portrait' : 'landscape'].info
  }

  /** The panel's pictures, oldest first. */
  list(panelId: string): ImageInfo[] {
    return this.repo.list(panelId)
  }

  get(panelId: string, fileId: string): ImageInfo | null {
    return this.repo.get(panelId, fileId)
  }

  /** A checked picture for an image entry. */
  store(panelId: string, { data, title = '', fileId, ext, mime }: NewPicture & CheckedImage): ImageInfo {
    const info: ImageInfo = { fileId, fileName: `${fileId}.${ext}`, mime, title: title.trim(), uploadedAt: toIso(this.clock.now()) }
    this.repo.save(panelId, info, data)
    return info
  }

  /** One of the panel's pictures (or a default one) by its file name: what the panel downloads and the web UI shows. */
  file(panelId: string, fileName: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileName === fileName) return { data: d.data, mime: d.info.mime }
    const info = this.repo.byName(panelId, fileName)
    const data = info && this.repo.read(panelId, info)
    return info && data ? { data, mime: info.mime } : null
  }

  /** One of the panel's pictures as uploaded (or a default one), by its file id. */
  source(panelId: string, fileId: string): Buffer | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return d.data
    const info = this.repo.get(panelId, fileId)
    return info && this.repo.read(panelId, info)
  }

  /** One of the panel's pictures as uploaded (or a default one), by its file id, with its type: for the web UI's crop. */
  original(panelId: string, fileId: string): { data: Buffer; mime: string } | null {
    for (const d of Object.values(DEFAULTS)) if (d.info.fileId === fileId) return { data: d.data, mime: d.info.mime }
    const info = this.repo.get(panelId, fileId)
    const data = info && this.repo.read(panelId, info)
    return info && data ? { data, mime: info.mime } : null
  }

  /** The pictures not in `used` go, rows and files. */
  prune(panelId: string, used: ReadonlySet<string>): void {
    this.repo.delete(panelId, this.repo.list(panelId).filter((p) => !used.has(p.fileId)))
  }
}

function defaultPicture(data: Buffer): { data: Buffer; info: ImageInfo } {
  const fileId = fileIdOf(data)
  return { data, info: { fileId, fileName: `${fileId}.png`, mime: 'image/png', title: DEFAULT_IMAGE_TITLE, uploadedAt: '' } }
}
