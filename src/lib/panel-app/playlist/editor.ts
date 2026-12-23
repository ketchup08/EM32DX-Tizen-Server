import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkUrl, intake, optionsOf, type PictureChange } from '../pictures/source.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { activePosition, MAX_PLAYLIST_ENTRIES, MAX_PLAYLIST_NAME, MAX_PLAYLISTS, type Playlist, type PlaylistEntry } from './model.js'
import { shuffleEntries } from './shuffle.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * A panel's playlists as the web UI edits them, with the new pictures a
 * change brings: every entry is checked before anything is stored, exactly
 * as the scheduler's are (the picture part is shared; pictures/source.ts).
 * Stored by PlaylistRepo; each edit announces `playlistChanged`, which the
 * panel app's wiring (context.ts) turns into a pruned library and fresh url
 * pictures.
 */

/** One entry as it is saved: where its picture comes from, and how it is shown. */
export interface PlaylistEntryChange extends PictureChange {
  type: PlaylistEntry['type']
}

/** A playlist as it is saved: its name (unique per panel), its entries in order, and the one it shows now (its index; the first when left out). */
export interface PlaylistChange {
  name: string
  entries: PlaylistEntryChange[]
  active?: number | undefined
}

export class PlaylistEditor {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly transaction: Transaction,
    private readonly pictures: PictureLibrary,
    private readonly events: PanelEvents,
  ) {}

  /** A panel's playlists, oldest first. */
  list(panelId: string): Playlist[] {
    return this.repo.list(panelId)
  }

  /** One of the panel's playlists; throws NoSuchEntry when the panel has no such playlist (another panel's counts as none). */
  get(panelId: string, playlistId: number): Playlist {
    return this.mustGet(panelId, playlistId)
  }

  /** A playlist's entries, in order: one `get` or `list` gave, so the panel's own. */
  entries(playlist: Pick<Playlist, 'id'>): PlaylistEntry[] {
    return this.repo.entries(playlist.id)
  }

  /** A new, empty playlist: the one the web UI opens to add its first entries. */
  create(panelId: string, name: string): Playlist {
    if (this.repo.list(panelId).length >= MAX_PLAYLISTS) throw new InvalidInput(`at most ${MAX_PLAYLISTS} playlists`)
    const playlist = this.repo.create(panelId, this.checkName(panelId, name, null))
    this.changed(panelId, 'a new playlist')
    return playlist
  }

  /**
   * A playlist and its entries removed; the scheduler entries that showed it
   * pick none again (the panel's first), so when there were any, the
   * scheduler changed too and says so.
   */
  remove(panelId: string, playlistId: number): void {
    const playlist = this.mustGet(panelId, playlistId)
    const picked = this.repo.pickedBy(playlistId)
    if (!this.repo.remove(playlistId)) throw new NoSuchEntry(`no playlist ${playlistId}`)
    this.changed(panelId, `the removed playlist ${playlist.name}`)
    if (picked > 0) this.events.emit({ type: 'schedulerChanged', panelId, what: `the removed playlist ${playlist.name}` })
  }

  /**
   * Saves the whole playlist (its name — a new one renames it — and its
   * entries) and its new pictures, in one step; the entries replace all there were
   * (new ids, the rotation starts over at `active`, the first when left out,
   * nothing taken yet — the panel shows that entry, and takes the next when
   * the playlist entry comes around).
   */
  replace(panelId: string, playlistId: number, input: PlaylistChange, pictures: NewPicture[] = []): Playlist {
    const playlist = this.mustGet(panelId, playlistId)
    if (input.entries.length > MAX_PLAYLIST_ENTRIES) throw new InvalidInput(`at most ${MAX_PLAYLIST_ENTRIES} entries`)
    const active = input.active ?? 0
    if (active !== 0 && (!Number.isInteger(active) || active < 0 || active >= input.entries.length)) {
      throw new InvalidInput(`the active picture ${active + 1} is not one of the ${input.entries.length} entries`)
    }
    const name = this.checkName(panelId, input.name, playlistId)
    const resolve = intake(this.pictures, playlist.panelId, pictures)
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve))
    this.transaction(() => {
      resolve.store()
      this.repo.replace(playlistId, entries)
      this.repo.rename(playlistId, name)
      if (active) this.repo.showFrom(playlistId, active)
    })
    this.changed(panelId, `the playlist ${name}`)
    return { ...playlist, name, cursor: active, lastTakenAt: null }
  }

  /**
   * The playlist moved one picture forward (1) or back (-1) from the one it
   * shows now, wrapping around: the panel shows that one from its next
   * question, and the rotation goes on from there. The playlist as it is
   * after it; an empty playlist stays as it is.
   */
  step(panelId: string, playlistId: number, by: -1 | 1): Playlist {
    const playlist = this.mustGet(panelId, playlistId)
    const length = this.repo.entries(playlistId).length
    const active = activePosition(playlist, length)
    if (active === null) return playlist
    const position = (active + by + length) % length
    this.repo.showFrom(playlistId, position)
    this.changed(panelId, `the playlist ${playlist.name} ${by > 0 ? 'forward' : 'back'} to picture ${position + 1}`)
    return { ...playlist, cursor: position, lastTakenAt: null }
  }

  /**
   * The playlist's entries in a new, random order — the server picks it, not
   * the client — keeping every entry and its id; its rotation starts over,
   * like a save. The playlist as it is after it.
   */
  shuffle(panelId: string, playlistId: number): Playlist {
    const playlist = this.mustGet(panelId, playlistId)
    this.transaction(() => {
      const entries = this.repo.entries(playlistId)
      if (entries.length > 1) this.repo.reorder(playlistId, shuffleEntries(entries).map((e) => e.id))
      this.repo.resetRotation(playlistId)
    })
    this.changed(panelId, `the playlist ${playlist.name} randomized`)
    return { ...playlist, cursor: 0, lastTakenAt: null }
  }

  /** Adds one entry at the end of the playlist (with its new picture, if it brings one); the entry. */
  addEntry(panelId: string, playlistId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.mustGet(panelId, playlistId)
    if (this.repo.entries(playlistId).length >= MAX_PLAYLIST_ENTRIES) throw new InvalidInput(`at most ${MAX_PLAYLIST_ENTRIES} entries`)
    const resolve = intake(this.pictures, playlist.panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    const id = this.transaction(() => {
      resolve.store()
      return this.repo.append(playlistId, entry)
    })
    this.changed(playlist.panelId, `a new entry in the playlist ${playlist.name}`)
    return { ...entry, id }
  }

  /** Changes one entry of the playlist, in its place (with its new picture, if it brings one). */
  changeEntry(panelId: string, playlistId: number, entryId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.mustGet(panelId, playlistId)
    const old = this.repo.entries(playlistId).find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    const resolve = intake(this.pictures, playlist.panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    this.transaction(() => {
      resolve.store()
      this.repo.update(playlistId, entryId, entry)
    })
    this.changed(playlist.panelId, `a changed entry in the playlist ${playlist.name}`)
    return { ...entry, id: entryId }
  }

  /** One entry removed from the playlist; throws when there was no such entry. */
  removeEntry(panelId: string, playlistId: number, entryId: number): void {
    const playlist = this.mustGet(panelId, playlistId)
    if (!this.repo.removeEntry(playlistId, entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    this.changed(playlist.panelId, `a removed entry in the playlist ${playlist.name}`)
  }

  /** The panel's playlist: another panel's is no playlist of this one. */
  private mustGet(panelId: string, playlistId: number): Playlist {
    const playlist = this.repo.get(playlistId)
    if (!playlist || playlist.panelId !== panelId) throw new NoSuchEntry(`no playlist ${playlistId}`)
    return playlist
  }

  /** A playlist name as it is stored: not blank, not too long, and not another playlist's (of the same panel, ignoring case). */
  private checkName(panelId: string, name: string, exceptId: number | null): string {
    const trimmed = name.trim()
    if (!trimmed) throw new InvalidInput('a playlist needs a name')
    if (trimmed.length > MAX_PLAYLIST_NAME) throw new InvalidInput(`a playlist name of at most ${MAX_PLAYLIST_NAME} characters`)
    const taken = this.repo.list(panelId).some((p) => p.id !== exceptId && p.name.toLowerCase() === trimmed.toLowerCase())
    if (taken) throw new InvalidInput(`a playlist named ${trimmed} already exists`)
    return trimmed
  }

  private changed(panelId: string, what: string): void {
    this.events.emit({ type: 'playlistChanged', panelId, what })
  }

  private entryOf(what: string, e: PlaylistEntryChange, resolve: { picture: (what: string, e: PictureChange) => string }): PlaylistEntry {
    const options = optionsOf(what, e.options)
    if (e.type === 'url') return { id: 0, type: 'url', image: null, url: checkUrl(what, e.url), options }
    return { id: 0, type: 'image', image: resolve.picture(what, e), url: null, options }
  }
}