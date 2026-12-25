import { readEntryOptions, type RenderOptions } from '../render/index.js'

/*
 * The playlists: the pictures each rotates through, in order, shared by all
 * panels. A playlist entry in a panel's scheduler picks one of them — when
 * that entry comes around (its cron), the panel takes the playlist's next
 * picture on the next question, wake or poll, and waking alone does not
 * advance it — so other entries (another picture, a url, a now entry) show in
 * between, and the panel picks up where it left off. Where a panel is in a
 * playlist (its cursor) is its own: panels showing the same playlist go on
 * independently. Each entry is a picture like a scheduler picture entry's — a
 * stored one (`image`), or one downloaded from a `url` — with its own render
 * options (the picture part is shared with scheduler entries;
 * pictures/source.ts).
 */

/** The longest a playlist's name may be. */
export const MAX_PLAYLIST_NAME = 40

/** Where a playlist entry's picture comes from: a stored one (image), or one downloaded from a URL (url). */
export const PLAYLIST_TYPES = ['image', 'url'] as const

/** The way up a screen is that a playlist's pictures are chosen for. */
export const ORIENTATIONS = ['landscape', 'portrait'] as const
export type Orientation = (typeof ORIENTATIONS)[number]

/** A playlist: what it is called, and the screen its pictures are chosen for (its entries are below). */
export interface Playlist {
  id: number
  name: string
  orientation: Orientation
}

/** Where a panel is in a playlist. */
export interface PlaylistCursor {
  /** The position of the next picture to take, wrapping around the entries. */
  cursor: number
  /** When the panel last took a picture; null: none yet, or none since it was moved (a step, or its picture removed). */
  lastTakenAt: string | null
}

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

/**
 * The position of the entry a panel at `cursor` shows of the playlist
 * (PlaylistRotation.peek): the one taken last, or the cursor's when none was
 * taken. Null for an empty playlist.
 */
export function activePosition({ cursor, lastTakenAt }: PlaylistCursor, length: number): number | null {
  if (length === 0) return null
  const at = lastTakenAt === null ? cursor : cursor - 1
  return ((at % length) + length) % length
}

/**
 * A panel's cursor after its playlist's entries changed from `before` to
 * `after` (their ids, in order): it stays at the picture it shows, wherever
 * that went, and goes on from there. When that picture is gone, the next one
 * still there follows it: shown now, and taken by the next occurrence before
 * the panel moves on. With none left of those there were, it starts over.
 */
export function moveCursor(before: readonly number[], after: readonly number[], at: PlaylistCursor): PlaylistCursor {
  const active = activePosition(at, before.length)
  if (active === null || after.length === 0) return { cursor: 0, lastTakenAt: null }
  const shown = after.indexOf(before[active]!)
  if (shown >= 0) return at.lastTakenAt === null ? { cursor: shown, lastTakenAt: null } : { cursor: (shown + 1) % after.length, lastTakenAt: at.lastTakenAt }
  for (let i = 1; i < before.length; i++) {
    const next = after.indexOf(before[(active + i) % before.length]!)
    if (next >= 0) return { cursor: next, lastTakenAt: null }
  }
  return { cursor: 0, lastTakenAt: null }
}

/**
 * The playlist a scheduler playlist entry shows, among `playlists`: the one
 * it picks. Null when it picks none, or one that is gone (the copy of the
 * scheduler the panel follows may still name a removed playlist): it shows
 * nothing then.
 */
export function pickedPlaylist(playlists: readonly { id: number }[], picked: number | null): number | null {
  return picked !== null && playlists.some((p) => p.id === picked) ? picked : null
}
