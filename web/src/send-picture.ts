/*
 * A picture sent from another page (the send page, SendView): handed over
 * with postMessage by the page that opened (or framed) this one. The server
 * takes PNG and JPEG only: anything else the browser can draw is turned into
 * a PNG here.
 *
 * The handover, from the opener or the parent:
 *   ← { type: 'em32dx:ready' }                          posted once this page is ready
 *   → { type: 'em32dx:picture', data: Blob | ArrayBuffer, name?: string }
 */

export const READY = 'em32dx:ready'
export const PICTURE = 'em32dx:picture'

const TAKEN = ['image/png', 'image/jpeg']

/** The picture as a PNG or JPEG file the server takes; other images are drawn into a PNG. Throws when it is no image. */
export async function asPicture(blob: Blob, name: string): Promise<File> {
  // "image/svg+xml; charset=utf-8": the type alone.
  const type = blob.type.split(';')[0]!.trim().toLowerCase() || (await sniff(blob))
  if (TAKEN.includes(type)) return new File([blob], name, { type })
  // Decoded by an <img>: anything the browser shows, SVG too (createImageBitmap takes no SVG).
  const src = URL.createObjectURL(type === 'image/svg+xml' ? new Blob([blob], { type }) : blob)
  try {
    const image = new Image()
    image.src = src
    try {
      await image.decode()
    } catch {
      throw new Error('That is not a picture the browser can read.')
    }
    // An SVG without a size of its own has none here.
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('The picture has no size (an SVG without width and height).')
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error('The picture could not be turned into a PNG.')
    return new File([png], `${name.replace(/\.[^.]*$/, '') || 'picture'}.png`, { type: 'image/png' })
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** PNG or JPEG by their first bytes, for a blob without a type; '' for anything else. */
async function sniff(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  return ''
}

/** The window that may hand a picture over: the opener, or the parent when framed; null for none. */
export function sender(): Window | null {
  if (window.opener) return window.opener as Window
  return window.parent !== window ? window.parent : null
}

/**
 * Waits for the sender to post a picture, after telling it this page is
 * ready; null when there is no sender, or it sends nothing within `ms`.
 */
export function receive(ms: number): Promise<File | null> {
  const from = sender()
  if (!from) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const done = (f: () => void) => {
      clearTimeout(timer)
      removeEventListener('message', onMessage)
      f()
    }
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { type?: unknown; data?: unknown; name?: unknown } | null
      if (e.source !== from || !m || m.type !== PICTURE) return
      const blob = m.data instanceof Blob ? m.data : m.data instanceof ArrayBuffer ? new Blob([m.data]) : null
      if (!blob) return done(() => reject(new Error('The page sent no picture data (a Blob or an ArrayBuffer).')))
      const name = typeof m.name === 'string' && m.name ? m.name : m.data instanceof File ? m.data.name : 'picture'
      done(() => asPicture(blob, name).then(resolve, reject))
    }
    const timer = setTimeout(() => done(() => resolve(null)), ms)
    addEventListener('message', onMessage)
    from.postMessage({ type: READY }, '*')
  })
}
