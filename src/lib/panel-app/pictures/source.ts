import { InvalidInput } from '../errors.js'
import { checkImage } from './image-file.js'
import type { NewPicture, PictureLibrary } from './library.js'
import { activeOptions, entryOptionsSchema, type RenderOptions } from '../render/index.js'

/*
 * Where an entry's picture comes from — the part scheduler entries and
 * playlist entries share: a stored picture (`image`, its file id), a new
 * upload (`upload`, its index among the request's pictures), or a `url` to
 * download it from. Both kinds of entry are saved the same way (every entry
 * is checked before anything is stored; the new pictures are kept by the
 * PictureLibrary), so the checking lives here, and both editors use it.
 */

/** An entry's picture as it is saved: where it comes from, and how it is shown. */
export interface PictureChange {
  image?: string | null
  upload?: number | null
  url?: string | null
  /** Render options of level `entry`; any left out are the panel's or the defaults. */
  options?: RenderOptions
}

/**
 * The new pictures sent with a change, checked at once (before anything is
 * stored); `picture` resolves an entry's picture to a file id: a stored one
 * (`image`) or a new one (`upload`, its index). `store` keeps the new ones.
 */
export function intake(pictures: PictureLibrary, owner: string, newPictures: NewPicture[], kind: 'panel' | 'playlist' = 'panel') {
  const checked = newPictures.map((p) => ({ ...p, ...checkImage(p.data) }))
  const known = new Set((kind === 'panel' ? pictures.list(owner) : pictures.listPlaylist(Number(owner))).map((i) => i.fileId))
  return {
    picture: (what: string, e: PictureChange): string => {
      if (e.upload === undefined || e.upload === null) {
        if (!e.image) throw new InvalidInput(`${what}: a picture entry needs a picture`)
        if (!known.has(e.image)) throw new InvalidInput(`${what}: no stored picture ${e.image}`)
        return e.image
      }
      const picture = checked[e.upload]
      if (!picture) throw new InvalidInput(`${what}: no new picture ${e.upload} was sent`)
      return picture.fileId
    },
    store: () => {
      for (const picture of checked) kind === 'panel' ? pictures.store(owner, picture) : pictures.storePlaylist(Number(owner), picture)
    },
  }
}

/** A url entry's URL: http or https. */
export function checkUrl(what: string, url: string | null | undefined): string {
  const text = (url ?? '').trim()
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new InvalidInput(`${what}: a url entry needs a URL to download its picture from`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new InvalidInput(`${what}: only http and https URLs`)
  return text
}

/** An entry's options: only those of level `entry`, each possible; a layout's settings only while it is chosen. */
export function optionsOf(what: string, options: RenderOptions | undefined): RenderOptions {
  const checked = entryOptionsSchema.safeParse(options ?? {})
  if (!checked.success) {
    const issue = checked.error.issues[0]!
    throw new InvalidInput(`${what}: options.${issue.path.join('.')}: ${issue.message}`)
  }
  return activeOptions(checked.data)
}