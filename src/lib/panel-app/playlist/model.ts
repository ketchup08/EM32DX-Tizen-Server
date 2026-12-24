import { readEntryOptions, type RenderOptions } from '../render/index.js'

/*
 * The playlists, global: each is a name and its entries (playlist_entries
 * below), and every panel has its own rotation of it (panel_playlist_rotation
 * below: a cursor and a last-taken time per panel). A playlist entry in the
 * scheduler picks one — when that entry comes around (its cron), the panel
 * takes the playlist's next picture on the next question, wake or poll, and
 * waking alone does not advance it — so other entries (another picture, a
 * url, a now entry) show in between, and the playlist picks up where it left
 * off. Each entry is a picture like a scheduler picture entry's — a stored
 * one (`image`), or one downloaded from a `url` — with its own render options
 * (the picture part is shared with scheduler entries; pictures/source.ts).
 */

/** The longest a playlist's name may be. */
export const MAX_PLAYLIST_NAME = 40

/** The most playlists there can be, globally (not per panel). */
export const MAX_PLAYLISTS = 20

/** Where a playlist entry's picture comes from: a stored one (image), or one downloaded from a URL (url). */
export const PLAYLIST_TYPES = ['image', 'url'] as const

/** A playlist, global: what it is called, and its entries below. Its rotation is per panel (panel_playlist_rotation). */
export interface Playlist {
  id: number
  name: string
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
/** Where one panel's rotation of a playlist is (the panel_playlist_rotation row). */
export interface PlaylistRotation {
  /** The position of the next picture to take, wrapping around the entries. */
  cursor: number
  /** When the playlist last took a picture; null: none since it was created or last saved. */
  lastTakenAt: string | null
}

/**
 * The position of the entry the playlist shows right now (PlaylistRotation.peek):
 * the one taken last, or the cursor's when none was taken since the last save
 * or step. Null for an empty playlist.
 */
export function activePosition(playlist: PlaylistRotation, length: number): number | null {
  if (length === 0) return null
  const at = playlist.lastTakenAt === null ? playlist.cursor : playlist.cursor - 1
  return ((at % length) + length) % length
}

/**
 * The playlist a scheduler playlist entry shows, among the global `playlists`
 * (oldest first): the one it picks, or the first when it picks none — or one
 * that is gone (the copy of the scheduler the panel follows may still name a
 * removed playlist). Null when there is no playlist.
 */
export function pickedPlaylist(playlists: readonly { id: number }[], picked: number | null): number | null {
  if (picked !== null && playlists.some((p) => p.id === picked)) return picked
  return playlists[0]?.id ?? null
}