import { and, asc, eq, notInArray } from 'drizzle-orm'
import type { Db } from '../../db.js'
import { playlistCursors, playlistEntries, playlists, schedulerEntries } from '../../schema.js'
import { toIso } from '../../time.js'
import { moveCursor, normalizePlaylistEntry, type Orientation, panelOrder, type Playlist, type PlaylistCursor, type PlaylistEntry, skipsLeft } from '../playlist/model.js'

/*
 * The playlists, as stored (schema.ts): shared by all panels, with their
 * entries in order, and where each panel is in each of them (its cursor). The
 * scheduler's playlist entries pick one by id; while such an entry is current
 * the panel takes that playlist's next picture (PlaylistRotation). A playlist
 * is removed with its entries and cursors, and the scheduler entries that
 * showed it pick none (set null). Whatever changes a playlist's entries moves
 * every panel's cursor with them (moveCursor), so each stays at its picture.
 */

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** An entry's columns, as a PlaylistEntry (before normalizePlaylistEntry). */
const entryColumns = { id: playlistEntries.id, type: playlistEntries.type, image: playlistEntries.image, url: playlistEntries.url, options: playlistEntries.options }

export class PlaylistRepo {
  constructor(private readonly db: Db) {}

  /** The playlists, oldest first. */
  list(): Playlist[] {
    return this.db.select().from(playlists).orderBy(asc(playlists.id)).all()
  }

  /** One playlist, or null when it is not there. */
  get(playlistId: number): Playlist | null {
    return this.db.select().from(playlists).where(eq(playlists.id, playlistId)).get() ?? null
  }

  /** A playlist's entries, in order: the playlist's, or a panel's (its cursor counts in that one). */
  entries(playlistId: number, panelId?: string): PlaylistEntry[] {
    const entries = this.db
      .select(entryColumns)
      .from(playlistEntries)
      .where(eq(playlistEntries.playlistId, playlistId))
      .orderBy(asc(playlistEntries.position))
      .all()
      .map(normalizePlaylistEntry)
    return panelId === undefined ? entries : panelOrder(entries, this.cursor(panelId, playlistId).seed)
  }

  /** Every entry of every playlist. */
  allEntries(): PlaylistEntry[] {
    return this.db.select(entryColumns).from(playlistEntries).orderBy(asc(playlistEntries.playlistId), asc(playlistEntries.position)).all().map(normalizePlaylistEntry)
  }

  /** A new, empty playlist. */
  create(name: string, orientation: Orientation): Playlist {
    return this.db.insert(playlists).values({ name, orientation }).returning().get()
  }

  /** The playlist's name and orientation. */
  describe(playlistId: number, { name, orientation }: Omit<Playlist, 'id'>): void {
    this.db.update(playlists).set({ name, orientation }).where(eq(playlists.id, playlistId)).run()
  }

  /** The panels with a scheduler entry that picks the playlist. */
  pickedBy(playlistId: number): string[] {
    return this.db
      .selectDistinct({ panelId: schedulerEntries.panelId })
      .from(schedulerEntries)
      .where(eq(schedulerEntries.playlist, playlistId))
      .all()
      .map((e) => e.panelId)
  }

  /** A playlist, its entries and cursors go together (their FKs cascade). */
  remove(playlistId: number): boolean {
    return this.db.delete(playlists).where(eq(playlists.id, playlistId)).run().changes > 0
  }

  /** Where the panel is in the playlist: at its start, with nothing taken, until it takes a picture. */
  cursor(panelId: string, playlistId: number): Required<PlaylistCursor> {
    return (
      this.db
        .select({ cursor: playlistCursors.cursor, lastTakenAt: playlistCursors.takenAt, skipped: playlistCursors.skipped, seed: playlistCursors.seed })
        .from(playlistCursors)
        .where(and(eq(playlistCursors.panelId, panelId), eq(playlistCursors.playlistId, playlistId)))
        .get() ?? { cursor: 0, lastTakenAt: null, skipped: [], seed: null }
    )
  }

  /** The panel set to show the entry at `position` now, with nothing taken or skipped: its next occurrence takes it before moving on. */
  showFrom(panelId: string, playlistId: number, position: number): void {
    this.setCursor(panelId, playlistId, position, null)
  }

  /** Where the panel is after it took a picture (`cursor`), and when (PlaylistRotation.store); the skips it came past are done with. */
  advance(panelId: string, playlistId: number, cursor: number, at: number): void {
    const before = this.cursor(panelId, playlistId)
    const ids = this.entries(playlistId, panelId).map((e) => e.id)
    this.setCursor(panelId, playlistId, cursor, toIso(at), skipsLeft(ids, before.skipped, before.cursor, cursor))
  }

  /** The panel shows the playlist in the random order of `seed`, or its own (null), going on from the picture it shows. */
  setOrder(panelId: string, playlistId: number, seed: number | null): void {
    const before = this.entries(playlistId, panelId)
    const at = this.cursor(panelId, playlistId)
    const ids = (entries: PlaylistEntry[]) => entries.map((e) => e.id)
    const { cursor, lastTakenAt } = moveCursor(ids(before), ids(panelOrder(this.entries(playlistId), seed)), at)
    this.setCursor(panelId, playlistId, cursor, lastTakenAt, at.skipped, seed)
  }

  /** A playlist's entries as given, in this order: one with the id of an entry it has changes that one, the others are new, and those not among them go. */
  replace(playlistId: number, entries: PlaylistEntry[]): void {
    this.edit(playlistId, (tx, ids) => {
      const kept = new Set<number>()
      const rows = entries.map((e) => {
        const known = ids.includes(e.id) && !kept.has(e.id)
        if (known) kept.add(e.id)
        return { e, known }
      })
      tx.delete(playlistEntries).where(and(eq(playlistEntries.playlistId, playlistId), notInArray(playlistEntries.id, [...kept]))).run()
      rows.forEach(({ e, known }, position) => {
        if (known) tx.update(playlistEntries).set({ position, ...columns(e) }).where(eq(playlistEntries.id, e.id)).run()
        else tx.insert(playlistEntries).values({ playlistId, position, ...columns(e) }).run()
      })
    })
  }

  /** Puts the entries in the given order: their ids, every one of them once. */
  reorder(playlistId: number, ids: number[]): void {
    this.edit(playlistId, (tx) => {
      ids.forEach((id, position) => {
        tx.update(playlistEntries)
          .set({ position })
          .where(and(eq(playlistEntries.playlistId, playlistId), eq(playlistEntries.id, id)))
          .run()
      })
    })
  }

  /** One entry at the end of the playlist: its id. */
  append(playlistId: number, entry: PlaylistEntry): number {
    return this.edit(playlistId, (tx) => {
      // The positions may have gaps (removed entries): after the last one there is.
      const last = tx.select({ position: playlistEntries.position }).from(playlistEntries).where(eq(playlistEntries.playlistId, playlistId)).all()
      const position = Math.max(-1, ...last.map((e) => e.position)) + 1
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

  /** One entry removed; false when there was none such. */
  removeEntry(playlistId: number, entryId: number): boolean {
    return this.edit(
      playlistId,
      (tx) => tx.delete(playlistEntries).where(and(eq(playlistEntries.playlistId, playlistId), eq(playlistEntries.id, entryId))).run().changes > 0,
    )
  }

  /** A change to the playlist's entries, in one step with every panel's cursor moved along (moveCursor). `change` gets the ids there were. */
  private edit<T>(playlistId: number, change: (tx: Tx, ids: number[]) => T): T {
    return this.db.transaction((tx) => {
      const ids = () =>
        tx
          .select({ id: playlistEntries.id })
          .from(playlistEntries)
          .where(eq(playlistEntries.playlistId, playlistId))
          .orderBy(asc(playlistEntries.position))
          .all()
          .map((e) => e.id)
      const before = ids()
      const done = change(tx, before)
      const after = ids()
      for (const row of tx.select().from(playlistCursors).where(eq(playlistCursors.playlistId, playlistId)).all()) {
        const order = (all: number[]) => panelOrder(all.map((id) => ({ id })), row.seed).map((e) => e.id)
        const { cursor, lastTakenAt } = moveCursor(order(before), order(after), { cursor: row.cursor, lastTakenAt: row.takenAt, skipped: row.skipped })
        tx.update(playlistCursors)
          .set({ cursor, takenAt: lastTakenAt, skipped: row.skipped.filter((id) => after.includes(id)) })
          .where(and(eq(playlistCursors.panelId, row.panelId), eq(playlistCursors.playlistId, playlistId)))
          .run()
      }
      return done
    })
  }

  /** `seed` left out: the order stays. */
  setCursor(panelId: string, playlistId: number, cursor: number, takenAt: string | null, skipped: number[] = [], seed?: number | null): void {
    this.db
      .insert(playlistCursors)
      .values({ panelId, playlistId, cursor, takenAt, skipped, seed })
      .onConflictDoUpdate({ target: [playlistCursors.panelId, playlistCursors.playlistId], set: { cursor, takenAt, skipped, seed } })
      .run()
  }
}

function columns(e: PlaylistEntry) {
  return { type: e.type, image: e.image, url: e.url, options: e.options }
}
