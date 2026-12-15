import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { PanelAppError } from './errors.js'

/* Picture files as the panel's app takes them: PNG or JPEG, named by their content. */

const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' }

export interface CheckedImage {
  fileId: string
  ext: string
  mime: string
}

/**
 * A PNG or JPEG picture's file id (from its content), type and extension.
 * The type comes from the bytes: browsers send an empty or odd one for some
 * files (.jfif, pictures dragged from other apps).
 */
export function checkImage(data: Uint8Array): CheckedImage {
  const mime = sniff(data)
  if (!mime) throw new PanelAppError('only PNG and JPEG pictures are supported')
  return { fileId: fileIdOf(data), ext: IMAGE_TYPES[mime]!, mime }
}

/** A downloaded picture as PNG or JPEG: any other kind sharp reads (WebP, GIF, ...) becomes a PNG. */
export async function asPicture(data: Uint8Array): Promise<Uint8Array> {
  try {
    if (sniff(data)) {
      await sharp(data).metadata()
      return data
    }
    return new Uint8Array(await sharp(data).png().toBuffer())
  } catch {
    throw new Error('not a picture')
  }
}

/** A picture's id: the start of its SHA-256. */
export function fileIdOf(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 16)
}

/** The bytes of a data: URL (the built-in pictures, imported inline). */
export function dataUrlBytes(url: string): Buffer {
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
}

function sniff(data: Uint8Array): string | null {
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  return null
}
