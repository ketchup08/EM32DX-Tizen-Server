import { and, asc, count, eq, inArray, max } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { panelPlaylistRotation, panels, playlistEntries, playlists, schedulerEntries } from '../../schema.js'
import { toIso } from '../../time.js'
import { InvalidInput } from '../errors.js'
import { MAX_PLAYLISTS, type Playlist, type PlaylistEntry, type PlaylistRotation, normalizePlaylistEntry } from '../playlist/model.js'

/*
 * The playlists, global (schema.ts): the playlists themselves (their names),
 * their entries in order, and where each panel's rotation is
 * (panel_playlist_rotation). The scheduler's playlist entries pick one by id;
 * while such an entry is current the panel takes that playlist's next picture
 * (PlaylistRotation.take) for its own panel. A playlist is removed with its
 * entries, and the scheduler entries that showed it pick none again (set
 * null), which the scheduler resolves to the oldest global playlist.
 */

/** A playlist's columns, as a Playlist. */
const playlistColumns = { id: playlists.id, name: playlists.name }
/** An entry's columns, as a PlaylistEntry (before normalizePlaylistEntry). */
const entryColumns = { id: playlistEntries.id, type: playlistEntries.type, image: playlistEntries.image, url: playlistEntries.url, options: playlistEntries.options }
/** A rotation's columns, as a PlaylistRotation. */
const rotationColumns = { cursor: panelPlaylistRotation.cursor, lastTakenAt: panelPlaylistRotation.takenAt }

export class PlaylistRepo {
  constructor(private readonly db: Db) {}

  /** Every playlist, oldest first. */
  list(): Playlist[] {
    return this.db.select(playlistColumns).from(playlists).orderBy(asc(playlists.id)).all()
  }

  /** One playlist, or null when it is not there. */
  get(playlistId: number): Playlist | null {
    return this.db.select(playlistColumns).from(playlists).where(eq(playlists.id, playlistId)).get() ?? null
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

  /**
   * The entries of the playlists the picks name, in playlist order then entry
   * order: a null pick is the oldest playlist (what a scheduler entry shows
   * when it picks none, or names one that is gone). Used for what a panel
   * shows and prunes, so a playlist keeps its pictures while one of the
   * panel's schedulers picks it.
   */
  entriesFor(picks: readonly (number | null)[]): PlaylistEntry[] {
    const ids = [
      ...new Set(
        picks
          .map((picked) => picked ?? this.list()[0]?.id)
          .filter((id): id is number => id !== undefined),
      ),
    ]
    if (ids.length === 0) return []
    return this.db
      .select(entryColumns)
      .from(playlistEntries)
      .where(inArray(playlistEntries.playlistId, ids))
      .orderBy(asc(playlistEntries.playlistId), asc(playlistEntries.position))
      .all()
      .map(normalizePlaylistEntry)
  }

  /** A new, empty playlist (cursor 0, never taken for any panel). */
  create(name: string): Playlist {
    if ((this.db.select({ n: count() }).from(playlists).get()?.n ?? 0) >= MAX_PLAYLISTS) throw new InvalidInput(`at most ${MAX_PLAYLISTS} playlists`)
    const { id } = this.db.insert(playlists).values({ name }).returning({ id: playlists.id }).get()
    return { id, name }
  }

  rename(playlistId: number, name: string): boolean {
    return this.db.update(playlists).set({ name }).where(eq(playlists.id, playlistId)).run().changes > 0
  }

  /** How many scheduler entries pick the playlist (their removal sets them to null). */
  pickedBy(playlistId: number): number {
    return this.db.select({ n: count() }).from(schedulerEntries).where(eq(schedulerEntries.playlist, playlistId)).get()?.n ?? 0
  }

  /** A playlist and its entries go together (the entries' FK cascades). */
  remove(playlistId: number): boolean {
    return this.db.delete(playlists).where(eq(playlists.id, playlistId)).run().changes > 0
  }

  /**
   * Replace a playlist's entries, and reset every panel's rotation to the
   * entry at `active` (the first when left out): the entries are new, so no
   * cursor would point at the same picture. The entries replace all there
   * were (new ids, the rotation starts over for every panel).
   */
  replace(playlistId: number, entries: PlaylistEntry[], active: number): void {
    this.db.transaction((tx) => {
      tx.delete(playlistEntries).where(eq(playlistEntries.playlistId, playlistId)).run()
      if (entries.length) {
        tx.insert(playlistEntries)
          .values(entries.map((e, position) => ({ playlistId, position, ...columns(e) })))
          .run()
      }
      const panelIds = tx.select({ id: panels.id }).from(panels).all()
      for (const { id } of panelIds) {
        tx.insert(panelPlaylistRotation)
          .values({ panelId: id, playlistId, cursor: active, takenAt: null })
          .onConflictDoUpdate({
            target: [panelPlaylistRotation.panelId, panelPlaylistRotation.playlistId],
            set: { cursor: active, takenAt: null },
          })
          .run()
      }
    })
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
   * an entry removed before it moves it back one — for every panel: the next
   * picture stays the next one everywhere. An empty playlist has no cursor.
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
      const remaining = ids.length - 1
      const rotations = tx.select({ panelId: panelPlaylistRotation.panelId, cursor: panelPlaylistRotation.cursor }).from(panelPlaylistRotation).where(eq(panelPlaylistRotation.playlistId, playlistId)).all()
      for (const { panelId, cursor } of rotations) {
        const next = remaining === 0 ? 0 : Math.min(cursor > index ? cursor - 1 : cursor, remaining)
        tx.update(panelPlaylistRotation)
          .set({ cursor: next })
          .where(and(eq(panelPlaylistRotation.panelId, panelId), eq(panelPlaylistRotation.playlistId, playlistId)))
          .run()
      }
      return true
    })
  }

  /**
   * Puts the entries in the given order (their ids, every one of them once);
   * only their positions change, so their ids and pictures stay. The caller
   * must pass every entry of the playlist exactly once. The rotation is the
   * caller's to reset (shuffle does, so a position still means the same entry
   * only until it is shuffled).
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

  /** The rotation starts over for one panel: the first entry next, and no picture taken since the save. */
  resetRotation(panelId: string, playlistId: number): void {
    this.showFrom(panelId, playlistId, 0)
  }

  /** Every panel's rotation of a playlist set to `active` (used after an order/content change: every panel restarts at the same picture). */
  resetAll(playlistId: number, active: number): void {
    const panelIds = this.db.select({ id: panels.id }).from(panels).all()
    for (const { id } of panelIds) this.showFrom(id, playlistId, active)
  }

  /**
   * The rotation set to show the entry at `position` now (for one panel): it
   * is the cursor's, with nothing taken (so the panel shows it, and its next
   * occurrence takes it again before moving on, as after a save).
   */
  showFrom(panelId: string, playlistId: number, position: number): void {
    this.db
      .insert(panelPlaylistRotation)
      .values({ panelId, playlistId, cursor: position, takenAt: null })
      .onConflictDoUpdate({ target: [panelPlaylistRotation.panelId, panelPlaylistRotation.playlistId], set: { cursor: position, takenAt: null } })
      .run()
  }

  /**
   * Where a playlist's rotation is for one panel: the row, or the start (0,
   * never taken) when there is none yet.
   */
  getRotation(panelId: string, playlistId: number): PlaylistRotation {
    return (
      this.db.select(rotationColumns).from(panelPlaylistRotation).where(and(eq(panelPlaylistRotation.panelId, panelId), eq(panelPlaylistRotation.playlistId, playlistId))).get() ?? {
        cursor: 0,
        lastTakenAt: null,
      }
    )
  }

  /**
   * Where a playlist's rotation is after it took a picture (`cursor`), and
   * when (PlaylistRotation.take, once it has a picture to show).
   */
  advance(panelId: string, playlistId: number, cursor: number, at: number): void {
    this.db
      .insert(panelPlaylistRotation)
      .values({ panelId, playlistId, cursor, takenAt: toIso(at) })
      .onConflictDoUpdate({ target: [panelPlaylistRotation.panelId, panelPlaylistRotation.playlistId], set: { cursor, takenAt: toIso(at) } })
      .run()
  }

  /** A row for (panel, playlist), so the first take has a rotation to write (the scheduler also calls this when it stores such an entry). */
  ensureRotation(panelId: string, playlistId: number): void {
    this.db.insert(panelPlaylistRotation).values({ panelId, playlistId }).onConflictDoNothing().run()
  }
}

function columns(e: PlaylistEntry) {
  return { type: e.type, image: e.image, url: e.url, options: e.options }
}