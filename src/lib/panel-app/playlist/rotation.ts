import type { Clock } from '../../clock.js'
import type { RenderOptions } from '../render/index.js'
import type { Downloads } from '../scheduler/timeline.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { PictureLibrary } from '../pictures/library.js'
import { activePosition, playlistNext, type Playlist, type PlaylistCursor, type PlaylistEntry } from './model.js'

/*
 * A playlist as a panel shows it, from where that panel is in it (its cursor:
 * other panels showing the playlist have their own): a playlist entry in the
 * scheduler picks a playlist — it advances when that entry itself comes
 * around (its cron), on the next question whether that is a wake or a poll,
 * and other entries show in between, so the playlist pauses and picks up
 * where it left off. The url pictures it needs are dueDownloads' sibling:
 * `due` lists the one the next take will need, so the panel app fetches it
 * before answering.
 */

export class PlaylistRotation {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly pictures: PictureLibrary,
    private readonly clock: Clock,
  ) {}

  /** The playlists, oldest first (what the screen resolves a playlist entry's pick to). */
  list(): Playlist[] {
    return this.repo.list()
  }

  /** Where the panel is in a playlist: the order it shows the entries in (their ids), its cursor and the entry it shows (positions in it; null when empty). */
  position(panelId: string, playlistId: number): Omit<Required<PlaylistCursor>, 'seed'> & { random: boolean; order: number[]; active: number | null } {
    const { seed, ...at } = this.repo.cursor(panelId, playlistId)
    const order = this.repo.entries(playlistId, panelId).map((e) => e.id)
    return { ...at, random: seed !== null, order, active: activePosition(at, order) }
  }

  /** The picture an entry brings right now: a stored one (image), or the url's last download; null when there is none. */
  pictureOf(panelId: string, entry: PlaylistEntry, downloads: Downloads): string | null {
    if (entry.type === 'image') return entry.image && this.pictures.get(panelId, entry.image) ? entry.image : null
    return entry.url ? (downloads.get(entry.url)?.fileId ?? null) : null
  }

  /**
   * The picture the panel shows for the playlist right now (every question
   * asks for this; a new one is taken when the playlist entry comes around,
   * not on waking alone — pictures/panel-screen.ts): the one taken last, or
   * the first when none was taken yet (nothing taken since the last save),
   * with its entry's options (over the scheduler entry's). Null for an empty
   * playlist, or when its picture is not there.
   */
  peek(panelId: string, playlistId: number, downloads: Downloads): { picture: string; options: RenderOptions } | null {
    const entries = this.repo.entries(playlistId, panelId)
    if (entries.length === 0) return null
    const entry = entries[activePosition(this.repo.cursor(panelId, playlistId), entries.map((e) => e.id))!]!
    const picture = this.pictureOf(panelId, entry, downloads)
    return picture === null ? null : { picture, options: entry.options }
  }

  /** The entry the panel takes next, with the picture it brings right now (what the web UI shows of a playlist entry); null when empty. */
  upcoming(panelId: string, playlistId: number, downloads: Downloads): (PlaylistEntry & { picture: string | null }) | null {
    const { cursor, skipped } = this.repo.cursor(panelId, playlistId)
    const next = playlistNext(this.repo.entries(playlistId, panelId), cursor, skipped)
    return next && { ...next.entry, picture: this.pictureOf(panelId, next.entry, downloads) }
  }

  /**
   * The url pictures needed before the next question is answered: the next
   * entry's, when it is a url entry whose picture is not there — or was
   * downloaded before the playlist last came around to it (each time it comes
   * around, its picture is downloaded anew, as a scheduler url entry's is).
   * It needs no occurrence: the cursor's entry is what the next take gives
   * (next()), whenever its occurrence comes, and a download after the last
   * take was not shown yet — so once per time around, ahead of the take
   * (AppConversation.fetchDue runs before every answer). A download that
   * failed leaves the entry without a picture: next() skips it.
   */
  due(panelId: string, playlistId: number, downloads: Downloads, now: number): { url: string; forAt: number }[] {
    const { cursor, lastTakenAt, skipped } = this.repo.cursor(panelId, playlistId)
    const next = playlistNext(this.repo.entries(playlistId, panelId), cursor, skipped)
    if (!next || next.entry.type !== 'url' || !next.entry.url) return []
    const url = next.entry.url
    const have = downloads.get(url)
    if (!have) return [{ url, forAt: now }]
    if (lastTakenAt && have.forAt < Date.parse(lastTakenAt)) return [{ url, forAt: now }]
    return []
  }

  /**
   * The picture an occurrence of a playlist entry at `at` brings, without
   * taking it: the next picture when that occurrence was not taken yet (it
   * came after the last take, or nothing was taken since the last save), else
   * the one taken last (peek). What the timeline shows for the entry
   * (scheduler/timeline.ts), so it compares and names the picture the panel
   * will get. `take`: what store() keeps when the panel's question shows it
   * (null when the occurrence was taken already).
   */
  pictureFor(panelId: string, playlistId: number, at: number, downloads: Downloads): { picture: string; options: RenderOptions; take: PlaylistTake | null } | null {
    if (taken(this.repo.cursor(panelId, playlistId), at)) {
      const shown = this.peek(panelId, playlistId, downloads)
      return shown && { ...shown, take: null }
    }
    const next = this.next(panelId, playlistId, downloads)
    return next && { picture: next.picture, options: next.entry.options, take: { panelId, playlistId, at, cursor: next.cursor } }
  }

  /**
   * Keeps a take (pictureFor's): the cursor moves past the picture shown and
   * the take is stamped with its occurrence, so the next picture waits for
   * the next occurrence. Only the panel's own question stores one
   * (AppConversation.answer, with the panel's state); a take of an
   * occurrence taken already (a second question at once) changes nothing.
   */
  store(take: PlaylistTake): boolean {
    if (!this.repo.get(take.playlistId) || taken(this.repo.cursor(take.panelId, take.playlistId), take.at)) return false
    this.repo.advance(take.panelId, take.playlistId, take.cursor, take.at)
    return true
  }

  /**
   * Takes the next picture for the occurrence at `at` at once (pictureFor
   * and store in one): the picture, or null when the playlist has no picture
   * at all or that occurrence was taken already.
   */
  take(panelId: string, playlistId: number, downloads: Downloads, at = this.clock.now()): { entry: PlaylistEntry; picture: string } | null {
    const next = this.next(panelId, playlistId, downloads)
    if (!next || !this.store({ panelId, playlistId, at, cursor: next.cursor })) return null
    return { entry: next.entry, picture: next.picture }
  }

  /**
   * The next picture at once, by hand (the frame's "next" button), in place of
   * the one the occurrence at `shownAt` brought: that one counts as taken, so
   * the playlist moves on again when its entry next comes around, not before
   * (`shownAt` may be a little ahead: the early window, scheduler/timeline.ts).
   * False when the playlist has no picture.
   */
  forward(panelId: string, playlistId: number, downloads: Downloads, shownAt: number, now = this.clock.now()): boolean {
    const next = this.next(panelId, playlistId, downloads)
    if (next) this.repo.advance(panelId, playlistId, next.cursor, Math.max(shownAt, now))
    return next !== null
  }

  /**
   * The picture the next take gives, and where the cursor goes after it: the
   * entry at the cursor, or the first after it with a picture — an entry
   * whose picture is gone (a stored one deleted, a url not downloaded) is
   * passed over, and its place comes around again. Those skipped by hand are
   * left out, unless no other has a picture.
   */
  private next(panelId: string, playlistId: number, downloads: Downloads, leaveOut = true): { entry: PlaylistEntry; picture: string; cursor: number } | null {
    const { cursor, skipped } = this.repo.cursor(panelId, playlistId)
    return this.nextFrom(panelId, playlistId, downloads, cursor, skipped, leaveOut)
  }

  /**
   * The next picture from a cursor (and the entries skipped by hand) without
   * taking it, and where the cursor would go after it. The timeline walks a
   * playlist's upcoming pictures with it, keeping the cursor (and the skips)
   * itself, so reading a timeline never takes anything.
   */
  private nextFrom(
    panelId: string,
    playlistId: number,
    downloads: Downloads,
    cursor: number,
    skipped: number[],
    leaveOut: boolean,
  ): { entry: PlaylistEntry; picture: string; cursor: number } | null {
    const entries = this.repo.entries(playlistId, panelId)
    if (entries.length === 0) return null
    for (let i = 0; i < entries.length; i++) {
      const position = (cursor + i) % entries.length
      if (leaveOut && skipped.includes(entries[position]!.id)) continue
      const picture = this.pictureOf(panelId, entries[position]!, downloads)
      if (picture !== null) return { entry: entries[position]!, picture, cursor: (position + 1) % entries.length }
    }
    return leaveOut && skipped.length ? this.nextFrom(panelId, playlistId, downloads, cursor, skipped, false) : null
  }

  /**
   * The next `count` pictures the playlist shows for the panel, in order, from
   * where the panel is (its cursor, the entries skipped by hand left out
   * unless none has a picture): what the timeline lists for a playlist entry.
   * Read-only — the cursor and the skips are not changed.
   */
  peekSequence(panelId: string, playlistId: number, downloads: Downloads, count: number): { picture: string; options: RenderOptions }[] {
    const { cursor, skipped } = this.repo.cursor(panelId, playlistId)
    const out: { picture: string; options: RenderOptions }[] = []
    let at = cursor
    let left = skipped
    while (out.length < count) {
      const next = this.nextFrom(panelId, playlistId, downloads, at, left, true)
      if (!next) break
      out.push({ picture: next.picture, options: next.entry.options })
      at = next.cursor
    }
    return out
  }
}

/** A panel's move in a playlist, for one occurrence of a playlist entry: where its cursor goes. */
export interface PlaylistTake {
  panelId: string
  playlistId: number
  /** The occurrence it is for (the take's stamp). */
  at: number
  cursor: number
}

/** Whether the occurrence at `at` was taken already: at or before the last take (none since the last save: not). */
function taken({ lastTakenAt }: PlaylistCursor, at: number): boolean {
  return lastTakenAt !== null && at <= Date.parse(lastTakenAt)
}
