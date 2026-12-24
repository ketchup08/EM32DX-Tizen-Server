import type { Clock } from '../../clock.js'
import type { RenderOptions } from '../render/index.js'
import type { Downloads } from '../scheduler/timeline.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { PictureLibrary } from '../pictures/library.js'
import { activePosition, playlistNext, type Playlist, type PlaylistEntry, type PlaylistRotation as PlaylistRotationState } from './model.js'

/*
 * One playlist as a panel shows it: a playlist entry in the scheduler picks a
 * playlist — it advances when that entry itself comes around (its cron), on
 * the next question whether that is a wake or a poll, and other entries show
 * in between, so the playlist pauses and picks up where it left off. The url
 * pictures it needs are dueDownloads' sibling: `due` lists the one the next
 * take will need, so the panel app fetches it before answering. Every
 * rotation method takes the panel: the cursor it reads and writes is that
 * panel's (panel_playlist_rotation), so panels on the same playlist keep
 * their own places.
 */

export class PlaylistRotation {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly pictures: PictureLibrary,
    private readonly clock: Clock,
  ) {}

  /** Every playlist, oldest first (what the screen resolves a playlist entry's pick to). */
  list(): Playlist[] {
    return this.repo.list()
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
    const playlist = this.repo.get(playlistId)
    if (!playlist) return null
    const entries = this.repo.entries(playlistId)
    if (entries.length === 0) return null
    const rotation = this.repo.getRotation(panelId, playlistId)
    const entry = entries[activePosition(rotation, entries.length)!]!
    const picture = this.pictureOf(panelId, entry, downloads)
    return picture === null ? null : { picture, options: entry.options }
  }

  /** The next few pictures of the playlist for one panel, starting at that panel's cursor and wrapping (what the web UI's playlist row shows). */
  upcoming(panelId: string, playlistId: number, downloads: Downloads, count: number): { entry: PlaylistEntry; picture: string | null }[] {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return []
    const entries = this.repo.entries(playlistId)
    if (entries.length === 0) return []
    const cursor = this.repo.getRotation(panelId, playlistId).cursor
    const out: { entry: PlaylistEntry; picture: string | null }[] = []
    for (let i = 0; i < Math.min(count, entries.length); i++) {
      const entry = entries[(cursor + i) % entries.length]!
      out.push({ entry, picture: this.pictureOf(panelId, entry, downloads) })
    }
    return out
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
    const playlist = this.repo.get(playlistId)
    if (!playlist) return []
    const entries = this.repo.entries(playlistId)
    const rotation = this.repo.getRotation(panelId, playlistId)
    const next = playlistNext(entries, rotation.cursor)
    if (!next || next.entry.type !== 'url' || !next.entry.url) return []
    const url = next.entry.url
    const have = downloads.get(url)
    if (!have) return [{ url, forAt: now }]
    if (rotation.lastTakenAt && have.forAt < Date.parse(rotation.lastTakenAt)) return [{ url, forAt: now }]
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
    const playlist = this.repo.get(playlistId)
    if (!playlist) return null
    const rotation = this.repo.getRotation(panelId, playlistId)
    if (taken(rotation, at)) {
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
    const playlist = this.repo.get(take.playlistId)
    if (!playlist || taken(this.repo.getRotation(take.panelId, take.playlistId), take.at)) return false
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
   * The picture the next take gives, and where the cursor goes after it: the
   * entry at the cursor, or the first after it with a picture — an entry
   * whose picture is gone (a stored one deleted, a url not downloaded) is
   * skipped, and its place comes around again.
   */
  private next(panelId: string, playlistId: number, downloads: Downloads): { entry: PlaylistEntry; picture: string; cursor: number } | null {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return null
    const entries = this.repo.entries(playlistId)
    const cursor = this.repo.getRotation(panelId, playlistId).cursor
    for (let i = 0; i < entries.length; i++) {
      const position = (cursor + i) % entries.length
      const picture = this.pictureOf(panelId, entries[position]!, downloads)
      if (picture !== null) return { entry: entries[position]!, picture, cursor: (position + 1) % entries.length }
    }
    return null
  }
}

/** A move of a playlist's rotation, for one occurrence of a playlist entry, for one panel: where its cursor goes. */
export interface PlaylistTake {
  panelId: string
  playlistId: number
  /** The occurrence it is for (the take's stamp). */
  at: number
  cursor: number
}

/** Whether the occurrence at `at` was taken already: at or before the last take (none since the last save: not). */
function taken(rotation: PlaylistRotationState, at: number): boolean {
  return rotation.lastTakenAt !== null && at <= Date.parse(rotation.lastTakenAt)
}