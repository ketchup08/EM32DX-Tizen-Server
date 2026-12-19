import type { Clock } from '../../clock.js'
import type { RenderOptions } from '../render/index.js'
import type { Downloads } from '../scheduler/timeline.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { PictureLibrary } from '../pictures/library.js'
import { playlistNext, type Playlist, type PlaylistEntry } from './model.js'

/*
 * One of a panel's playlists as the panel shows it: a playlist entry in the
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

  /** The panel's playlists, oldest first (what the screen resolves a playlist entry's pick to). */
  list(panelId: string): Playlist[] {
    return this.repo.list(panelId)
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
  peek(playlistId: number, downloads: Downloads): { picture: string; options: RenderOptions } | null {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return null
    const entries = this.repo.entries(playlistId)
    if (entries.length === 0) return null
    const at = playlist.lastTakenAt === null ? playlist.cursor : playlist.cursor - 1
    const position = ((at % entries.length) + entries.length) % entries.length
    const entry = entries[position]!
    const picture = this.pictureOf(playlist.panelId, entry, downloads)
    return picture === null ? null : { picture, options: entry.options }
  }

  /** The next few pictures of the playlist, starting at the cursor and wrapping (what the web UI's playlist row shows). */
  upcoming(playlistId: number, downloads: Downloads, count: number): { entry: PlaylistEntry; picture: string | null }[] {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return []
    const entries = this.repo.entries(playlistId)
    if (entries.length === 0) return []
    const out: { entry: PlaylistEntry; picture: string | null }[] = []
    for (let i = 0; i < Math.min(count, entries.length); i++) {
      const entry = entries[(playlist.cursor + i) % entries.length]!
      out.push({ entry, picture: this.pictureOf(playlist.panelId, entry, downloads) })
    }
    return out
  }

  /**
   * The url pictures needed before the next question is answered: the next
   * entry's, when it is a url entry whose picture is not there — or was
   * downloaded before the playlist last came around to it (each time it comes
   * around, its picture is downloaded anew, as a scheduler url entry's is).
   */
  due(playlistId: number, downloads: Downloads, now: number): { url: string; forAt: number }[] {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return []
    const entries = this.repo.entries(playlistId)
    const next = playlistNext(entries, playlist.cursor)
    if (!next || next.entry.type !== 'url' || !next.entry.url) return []
    const url = next.entry.url
    const have = downloads.get(url)
    if (!have) return [{ url, forAt: now }]
    if (playlist.lastTakenAt && have.forAt < Date.parse(playlist.lastTakenAt)) return [{ url, forAt: now }]
    return []
  }

  /**
   * The panel shows the playlist and advances it when the playlist entry
   * comes around — a fresh wake, a poll or anything else does not advance it
   * by itself (pictures/panel-screen.ts compares the entry's occurrence with
   * the last take). Takes the next picture and stamps the take with `at` —
   * the occurrence that triggered it, so the next one waits for the next
   * occurrence — moving the cursor past it. An entry whose picture is gone
   * (a stored one deleted, a url never downloaded) is skipped: its place
   * comes around again. Null when the playlist has no picture at all (the
   * entry then shows the picture of the one before, or the default).
   */
  take(playlistId: number, downloads: Downloads, at = this.clock.now()): { entry: PlaylistEntry; picture: string } | null {
    const playlist = this.repo.get(playlistId)
    if (!playlist) return null
    const entries = this.repo.entries(playlistId)
    if (entries.length === 0) return null
    for (let i = 0; i < entries.length; i++) {
      const position = (playlist.cursor + i) % entries.length
      const picture = this.pictureOf(playlist.panelId, entries[position]!, downloads)
      if (picture === null) continue
      this.repo.advance(playlistId, (position + 1) % entries.length, at)
      return { entry: entries[position]!, picture }
    }
    return null
  }
}