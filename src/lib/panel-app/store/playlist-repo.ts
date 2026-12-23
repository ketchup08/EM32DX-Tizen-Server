import { and, asc, count, eq, max } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { panelPlaylists, playlistEntries, schedulerEntries } from '../../schema.js'
import { toIso } from '../../time.js'
import { type Playlist, type PlaylistEntry, normalizePlaylistEntry } from '../playlist/model.js'

/*
 * A panel's playlists, as stored (schema.ts): the playlists themselves
 * (their name, and where each one's rotation is), and their entries in
 * order. The scheduler's playlist entries pick one by id; while such an
 * entry is current the panel takes that playlist's next picture
 * (PlaylistRotation.take). A playlist is removed with its entries, and the
 * scheduler entries that showed it pick none again (set null).
 */

/** A playlist's columns, as a Playlist. */
const playlistColumns = { id: panelPlaylists.id, panelId: panelPlaylists.panelId, name: panelPlaylists.name, cursor: panelPlaylists.cursor, lastTakenAt: panelPlaylists.takenAt }
/** An entry's columns, as a PlaylistEntry (before normalizePlaylistEntry). */
const entryColumns = { id: playlistEntries.id, type: playlistEntries.type, image: playlistEntries.image, url: playlistEntries.url, options: playlistEntries.options }

export class PlaylistRepo {
  constructor(private readonly db: Db) {}

  /** A panel's playlists, oldest first: the first is what a playlist entry shows when it picks none. */
  list(panelId: string): Playlist[] {
    return this.db
      .select(playlistColumns)
      .from(panelPlaylists)
      .where(eq(panelPlaylists.panelId, panelId))
      .orderBy(asc(panelPlaylists.id))
      .all()
  }

  /** One playlist, or null when it is not there. */
  get(playlistId: number): Playlist | null {
    return this.db.select(playlistColumns).from(panelPlaylists).where(eq(panelPlaylists.id, playlistId)).get() ?? null
  }

  /** A playlist's entries, in order. */
  entries(playlistId: number): PlaylistEntry[] {
    return this.db
      .select(entryColumns)
      .from(playlistEntries)
      .where(eq(playlistEntries.playlistId, playlistId))
      .orderBy(asc(playlistEntries.position))
      .all()
      .map(normalizePlaylistEntry)
  }

  /** Every entry of the panel's playlists, in order (what the pruner and render specs count as in play). */
  entriesOfPanel(panelId: string): PlaylistEntry[] {
    return this.db
      .select(entryColumns)
      .from(playlistEntries)
      .innerJoin(panelPlaylists, eq(playlistEntries.playlistId, panelPlaylists.id))
      .where(eq(panelPlaylists.panelId, panelId))
      .orderBy(asc(playlistEntries.playlistId), asc(playlistEntries.position))
      .all()
      .map(normalizePlaylistEntry)
  }

  /** A new, empty playlist: its row (cursor 0, never taken). */
  create(panelId: string, name: string): Playlist {
    const { id } = this.db.insert(panelPlaylists).values({ panelId, name }).returning({ id: panelPlaylists.id }).get()
    return { id, panelId, name, cursor: 0, lastTakenAt: null }
  }

  rename(playlistId: number, name: string): boolean {
    return this.db.update(panelPlaylists).set({ name }).where(eq(panelPlaylists.id, playlistId)).run().changes > 0
  }

  /** How many scheduler entries pick the playlist (its removal sets them back to the panel's first). */
  pickedBy(playlistId: number): number {
    return this.db.select({ n: count() }).from(schedulerEntries).where(eq(schedulerEntries.playlist, playlistId)).get()?.n ?? 0
  }

  /** A playlist and its entries go together (the entries' FK cascades). */
  remove(playlistId: number): boolean {
    return this.db.delete(panelPlaylists).where(eq(panelPlaylists.id, playlistId)).run().changes > 0
  }

  /** Replace a playlist's entries, and reset its rotation: saving the whole playlist (as the old per-panel save did). */
  replace(playlistId: number, entries: PlaylistEntry[]): void {
    this.db.transaction((tx) => {
      tx.delete(playlistEntries).where(eq(playlistEntries.playlistId, playlistId)).run()
      if (entries.length) {
        tx.insert(playlistEntries).values(entries.map((e, position) => ({ playlistId, position, ...columns(e) }))).run()
      }
      tx.update(panelPlaylists).set({ cursor: 0, takenAt: null }).where(eq(panelPlaylists.id, playlistId)).run()
    })
  }

  /**
   * Puts the entries in the given order (their ids, every one of them once);
   * only their positions change, so their ids and pictures stay. The caller
   * must pass every entry of the playlist exactly once.
   */
  reorder(playlistId: number, ids: number[]): void {
    this.db.transaction((tx) => {
      ids.forEach((id, position) => {
        tx.update(playlistEntries)
          .set({ position })
          .where(and(eq(playlistEntries.playlistId, playlistId), eq(playlistEntries.id, id)))
          .run()
      })
    })
  }

  /** The rotation starts over: the first entry next, and no picture taken since the save. */
  resetRotation(playlistId: number): void {
    this.showFrom(playlistId, 0)
  }

  /**
   * The rotation set to show the entry at `position` now: it is the cursor's,
   * with nothing taken (so the panel shows it, and its next occurrence takes
   * it again before moving on, as after a save).
   */
  showFrom(playlistId: number, position: number): void {
    this.db.update(panelPlaylists).set({ cursor: position, takenAt: null }).where(eq(panelPlaylists.id, playlistId)).run()
  }

  /** One entry at the end of the playlist: its id. */
  append(playlistId: number, entry: PlaylistEntry): number {
    return this.db.transaction((tx) => {
      const last = tx.select({ position: max(playlistEntries.position) }).from(playlistEntries).where(eq(playlistEntries.playlistId, playlistId)).get()
      const position = (last?.position ?? -1) + 1
      return tx.insert(playlistEntries).values({ playlistId, position, ...columns(entry) }).returning({ id: playlistEntries.id }).get().id
    })
  }

  update(playlistId: number, entryId: number, entry: PlaylistEntry): void {
    this.db
      .update(playlistEntries)
      .set(columns(entry))
      .where(and(eq(playlistEntries.playlistId, playlistId), eq(playlistEntries.id, entryId)))
      .run()
  }

  /**
   * One entry removed. The cursor is an index into the entries in order, so
   * an entry removed before it moves it back one: the next picture stays the
   * next picture.
   */
  removeEntry(playlistId: number, entryId: number): boolean {
    return this.db.transaction((tx) => {
      const ids = tx
        .select({ id: playlistEntries.id })
        .from(playlistEntries)
        .where(eq(playlistEntries.playlistId, playlistId))
        .orderBy(asc(playlistEntries.position))
        .all()
        .map((e) => e.id)
      const index = ids.indexOf(entryId)
      if (index < 0) return false
      tx.delete(playlistEntries).where(and(eq(playlistEntries.playlistId, playlistId), eq(playlistEntries.id, entryId))).run()
      const cursor = tx.select({ cursor: panelPlaylists.cursor }).from(panelPlaylists).where(eq(panelPlaylists.id, playlistId)).get()?.cursor ?? 0
      if (index < cursor) tx.update(panelPlaylists).set({ cursor: cursor - 1 }).where(eq(panelPlaylists.id, playlistId)).run()
      return true
    })
  }

  /**
   * Where a playlist's rotation is after it took a picture (`cursor`), and
   * when (PlaylistRotation.take, once it has a picture to show).
   */
  advance(playlistId: number, cursor: number, at: number): void {
    this.db.update(panelPlaylists).set({ cursor, takenAt: toIso(at) }).where(eq(panelPlaylists.id, playlistId)).run()
  }
}

function columns(e: PlaylistEntry) {
  return { type: e.type, image: e.image, url: e.url, options: e.options }
}