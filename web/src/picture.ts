import type { RenderOptions } from './api'

/**
 * A picture in the scheduler form, and how it is shown: a stored picture or a
 * new file (stored when the scheduler is saved), with its entry's render
 * options. The options of a layout not chosen are kept while editing, so
 * switching back loses none; the server drops them when the entry is saved.
 */
export interface Picture {
  /** A stored picture (file id), or null. */
  image: string | null
  /** A new picture, stored when the scheduler is saved. */
  file: File | null
  /** The entry's render options: only what is set, the rest is the panel's or the default. */
  options: RenderOptions
}

/** A picture as an entry has it (a stored one, or none yet), with a copy of its options (plain: not the reactive original). */
export function pictureOf(p: { image?: string | null; options?: RenderOptions } | null): Picture {
  return { image: p?.image ?? null, file: null, options: JSON.parse(JSON.stringify(p?.options ?? {})) as RenderOptions }
}
