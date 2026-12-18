import { readEntryOptions, type RenderOptions } from '../render/index.js'

/*
 * A panel's playlist: the pictures it rotates through, in order. A playlist
 * entry in the scheduler shows the playlist — when that entry comes around
 * (its cron), the panel takes the playlist's next picture on the next
 * question, wake or poll, and waking alone does not advance it — so other
 * entries (another picture, a url, a now entry) show in between, and the
 * playlist picks up where it left off. Each entry is a
 * picture like a scheduler picture entry's — a stored one (`image`), or one
 * downloaded from a `url` — with its own render options (the picture part is
 * shared with scheduler entries; pictures/source.ts).
 */

/** How many entries a playlist may have (as the scheduler's MAX_ENTRIES). */
export const MAX_PLAYLIST_ENTRIES = 24

/** Where a playlist entry's picture comes from: a stored one (image), or one downloaded from a URL (url). */
export const PLAYLIST_TYPES = ['image', 'url'] as const

/** One entry of the playlist: where its picture comes from, and how it is shown. */
export interface PlaylistEntry {
  id: number
  /** Where the picture comes from: a stored one (image), or one downloaded from `url`. */
  type: (typeof PLAYLIST_TYPES)[number]
  image: string | null
  url: string | null
  options: RenderOptions
}

/** An entry as stored: its options may be loose, and an entry saved by an editor has no id yet. */
export type StoredPlaylistEntry = Omit<PlaylistEntry, 'id' | 'options'> & { id?: number; options?: unknown }

/** An entry as stored, read for the rotation: its options validated like a scheduler entry's. */
export function normalizePlaylistEntry(e: StoredPlaylistEntry): PlaylistEntry {
  return { id: e.id ?? 0, type: e.type, image: e.image ?? null, url: e.url ?? null, options: readEntryOptions(e.options) }
}

/**
 * The picture the rotation takes next: the entry at `cursor` (wrapping
 * around), and where the cursor goes after it. Null for an empty playlist.
 */
export function playlistNext(entries: PlaylistEntry[], cursor: number): { entry: PlaylistEntry; cursor: number } | null {
  if (entries.length === 0) return null
  const position = ((cursor % entries.length) + entries.length) % entries.length
  return { entry: entries[position]!, cursor: (position + 1) % entries.length }
}