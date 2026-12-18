import { and, asc, eq, max } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { panelPlaylists, playlistEntries } from '../../schema.js'
import { toIso } from '../../time.js'
import { normalizePlaylistEntry, type PlaylistEntry } from '../playlist/model.js'

/*
 * The playlist as stored: `panel_playlists` (where the rotation is) and
 * `playlist_entries` (in order, by `position`). Reads never write; edits go
 * through PlaylistEditor, and the rotation's taking of the next picture
 * (while a playlist entry is current) through PlaylistRotation.take. An
 * unknown panel reads as an empty playlist — the routes guard panels before
 * they get here.
 */

export class PlaylistRepo {
  constructor(private readonly db: Db) {}

  /** The panel's playlist, in order. */
  get(panelId: string): PlaylistEntry[] {
    return this.db
      .select({
        id: playlistEntries.id,
        type: playlistEntries.type,
        image: playlistEntries.image,
        url: playlistEntries.url,
        options: playlistEntries.options,
      })
      .from(playlistEntries)
      .where(eq(playlistEntries.panelId, panelId))
      .orderBy(asc(playlistEntries.position))
      .all()
      .map(normalizePlaylistEntry)
  }

  /** Where the rotation is: the position of the next picture to take. */
  cursor(panelId: string): number {
    return this.db.select({ cursor: panelPlaylists.cursor }).from(panelPlaylists).where(eq(panelPlaylists.panelId, panelId)).get()?.cursor ?? 0
  }

  /** When the playlist last took a picture; null when it never did since its last save. */
  lastTakenAt(panelId: string): string | null {
    return this.db.select({ takenAt: panelPlaylists.takenAt }).from(panelPlaylists).where(eq(panelPlaylists.panelId, panelId)).get()?.takenAt ?? null
  }

  /** The entries replace all there were (new ids, positions from 0); the rotation starts over, nothing taken yet. */
  replace(panelId: string, entries: PlaylistEntry[]): void {
    this.db.transaction((tx) => {
      tx.delete(playlistEntries).where(eq(playlistEntries.panelId, panelId)).run()
      if (entries.length) {
        tx.insert(playlistEntries)
          .values(entries.map((e, position) => ({ panelId, position, ...columns(e) })))
          .run()
      }
      tx.insert(panelPlaylists)
        .values({ panelId, cursor: 0, takenAt: null })
        .onConflictDoUpdate({ target: panelPlaylists.panelId, set: { cursor: 0, takenAt: null } })
        .run()
    })
  }

  /** One entry after the last; its new id. */
  append(panelId: string, entry: PlaylistEntry): number {
    return this.db.transaction((tx) => {
      const last = tx.select({ position: max(playlistEntries.position) }).from(playlistEntries).where(eq(playlistEntries.panelId, panelId)).get()
      const position = (last?.position ?? -1) + 1
      return tx.insert(playlistEntries).values({ panelId, position, ...columns(entry) }).returning({ id: playlistEntries.id }).get().id
    })
  }

  /** One entry changed in its place. */
  update(panelId: string, entryId: number, entry: PlaylistEntry): void {
    this.db
      .update(playlistEntries)
      .set(columns(entry))
      .where(and(eq(playlistEntries.panelId, panelId), eq(playlistEntries.id, entryId)))
      .run()
  }

  /** Whether there was such an entry to remove. */
  remove(panelId: string, entryId: number): boolean {
    return this.db.delete(playlistEntries).where(and(eq(playlistEntries.panelId, panelId), eq(playlistEntries.id, entryId))).run().changes > 0
  }

  /**
   * The rotation moves on to `cursor`, and the take is stamped (a url entry's
   * picture is downloaded anew when it comes around again). Called by
   * PlaylistRotation.take, once it has a picture to show.
   */
  advance(panelId: string, cursor: number, at: number): void {
    this.db
      .insert(panelPlaylists)
      .values({ panelId, cursor, takenAt: toIso(at) })
      .onConflictDoUpdate({ target: panelPlaylists.panelId, set: { cursor, takenAt: toIso(at) } })
      .run()
  }
}

/** An entry's columns (its id and position aside). */
function columns(e: PlaylistEntry) {
  return { type: e.type, image: e.image, url: e.url, options: e.options }
}