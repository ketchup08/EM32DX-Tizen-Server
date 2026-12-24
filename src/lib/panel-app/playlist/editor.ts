import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkUrl, intake, optionsOf, type PictureChange } from '../pictures/source.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { activePosition, MAX_PLAYLIST_NAME, type Playlist, type PlaylistEntry, type PlaylistRotation } from './model.js'
import { shuffleEntries } from './shuffle.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * The playlists, global, as the web UI edits them (the Playlists page), with
 * the new pictures a change brings: every entry is checked before anything is
 * stored, exactly as the scheduler's are (the picture part is shared;
 * pictures/source.ts). Stored by PlaylistRepo; each edit announces
 * `playlistChanged` with the playlist, which the panel app's wiring (context.ts)
 * turns into a pruned playlist library and fresh url pictures. A change to the
 * entries or the order is for every panel (it resets their rotations), while
 * the step (one picture forward/back) is one panel's rotation.
 */

/** One entry as it is saved: where its picture comes from, and how it is shown. */
export interface PlaylistEntryChange extends PictureChange {
  type: PlaylistEntry['type']
}

/** A playlist as it is saved: its name (unique globally), its entries in order, and the one it shows now (its index; the first when left out). */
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

  /** Every playlist, oldest first. */
  list(): Playlist[] {
    return this.repo.list()
  }

  /** One playlist; throws NoSuchEntry when there is none. */
  get(playlistId: number): Playlist {
    return this.mustGet(playlistId)
  }

  /** A playlist's entries, in order. */
  entries(playlistId: number): PlaylistEntry[] {
    return this.repo.entries(playlistId)
  }

  /** One panel's rotation of a playlist (cursor, last taken), for the web UI (its view). */
  getRotation(panelId: string, playlistId: number): PlaylistRotation {
    return this.repo.getRotation(panelId, playlistId)
  }

  /** A new, empty playlist, opened to add its first entries. */
  create(name: string): Playlist {
    const playlist = this.repo.create(this.checkName(name, null))
    this.changed(playlist.id, 'a new playlist')
    return playlist
  }

  /**
   * A playlist and its entries removed; the scheduler entries that showed it
   * pick none again (the oldest global), so when there were any, the
   * scheduler changed too and says so. Its pictures go with it.
   */
  remove(playlistId: number): void {
    const playlist = this.mustGet(playlistId)
    if (!this.repo.remove(playlistId)) throw new NoSuchEntry(`no playlist ${playlistId}`)
    this.changed(playlistId, `the removed playlist ${playlist.name}`)
  }

  /**
   * Saves the whole playlist (its name — a new one renames it — and its
   * entries) and its new pictures, in one step; the entries replace all there
   * were (new ids, every panel's rotation starts over at `active`, the first
   * when left out, nothing taken yet — the panels show that entry, and take
   * the next when their playlist entry comes around).
   */
  replace(playlistId: number, input: PlaylistChange, pictures: NewPicture[] = []): Playlist {
    const playlist = this.mustGet(playlistId)
    const active = input.active ?? 0
    if (active !== 0 && (!Number.isInteger(active) || active < 0 || active >= input.entries.length)) {
      throw new InvalidInput(`the active picture ${active + 1} is not one of the ${input.entries.length} entries`)
    }
    const name = this.checkName(input.name, playlistId)
    // The pictures belong to the playlist, not a panel: they go to playlists/<id>/.
    const resolve = intake(this.pictures, String(playlistId), pictures, 'playlist')
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve))
    this.transaction(() => {
      resolve.store()
      this.repo.replace(playlistId, entries, active)
      this.repo.rename(playlistId, name)
    })
    this.changed(playlistId, `the playlist ${name}`)
    return { ...playlist, name }
  }

  /**
   * The playlist moved one picture forward (1) or back (-1) from the one the
   * given panel shows now, wrapping around: that panel shows it from its next
   * question, and its rotation goes on from there. The playlist as it is.
   */
  step(panelId: string, playlistId: number, by: -1 | 1): Playlist {
    const playlist = this.mustGet(playlistId)
    const length = this.repo.entries(playlistId).length
    const rotation = this.repo.getRotation(panelId, playlistId)
    const active = activePosition(rotation, length)
    if (active === null) return playlist
    const position = (active + by + length) % length
    this.repo.showFrom(panelId, playlistId, position)
    this.changed(playlistId, `the playlist ${playlist.name} ${by > 0 ? 'forward' : 'back'} to picture ${position + 1} for this panel`)
    return { ...playlist, name: playlist.name }
  }

  /**
   * The playlist's entries in a new, random order — the server picks it, not
   * the client — keeping every entry and its id; every panel's rotation
   * starts over, as after a save. The playlist as it is after it.
   */
  shuffle(playlistId: number): Playlist {
    const playlist = this.mustGet(playlistId)
    this.transaction(() => {
      const entries = this.repo.entries(playlistId)
      if (entries.length > 1) this.repo.reorder(playlistId, shuffleEntries(entries).map((e) => e.id))
      this.repo.resetAll(playlistId, 0)
    })
    this.changed(playlistId, `the playlist ${playlist.name} randomized`)
    return { ...playlist, name: playlist.name }
  }

  /** Adds one entry at the end of the playlist (with its new picture, if it brings one); the entry. */
  addEntry(playlistId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.mustGet(playlistId)
    // A playlist's picture is the playlist's own file.
    const resolve = intake(this.pictures, String(playlistId), pictures, 'playlist')
    const entry = this.entryOf('the entry', input, resolve)
    const id = this.transaction(() => {
      resolve.store()
      return this.repo.append(playlistId, entry)
    })
    this.changed(playlistId, `a new entry in the playlist ${playlist.name}`)
    return { ...entry, id }
  }

  /** Changes one entry of the playlist, in its place (with its new picture, if it brings one). */
  changeEntry(playlistId: number, entryId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.mustGet(playlistId)
    const old = this.repo.entries(playlistId).find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    const resolve = intake(this.pictures, String(playlistId), pictures, 'playlist')
    const entry = this.entryOf('the entry', input, resolve)
    this.transaction(() => {
      resolve.store()
      this.repo.update(playlistId, entryId, entry)
    })
    this.changed(playlistId, `a changed entry in the playlist ${playlist.name}`)
    return { ...entry, id: entryId }
  }

  /** One entry removed from the playlist; throws when there was no such entry. The panels' cursors follow it (PlaylistRepo.removeEntry). */
  removeEntry(playlistId: number, entryId: number): void {
    const playlist = this.mustGet(playlistId)
    if (!this.repo.removeEntry(playlistId, entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    this.changed(playlistId, `a removed entry in the playlist ${playlist.name}`)
  }

  /** The playlist, or NoSuchEntry when there is none. */
  private mustGet(playlistId: number): Playlist {
    const playlist = this.repo.get(playlistId)
    if (!playlist) throw new NoSuchEntry(`no playlist ${playlistId}`)
    return playlist
  }

  /** A playlist name as it is stored: not blank, not too long, and not another playlist's (globally, ignoring case). */
  private checkName(name: string, exceptId: number | null): string {
    const trimmed = name.trim()
    if (!trimmed) throw new InvalidInput('a playlist needs a name')
    if (trimmed.length > MAX_PLAYLIST_NAME) throw new InvalidInput(`a playlist name of at most ${MAX_PLAYLIST_NAME} characters`)
    const taken = this.repo.list().some((p) => p.id !== exceptId && p.name.toLowerCase() === trimmed.toLowerCase())
    if (taken) throw new InvalidInput(`a playlist named ${trimmed} already exists`)
    return trimmed
  }

  private changed(playlistId: number, what: string): void {
    this.events.emit({ type: 'playlistChanged', playlistId, what })
  }

  private entryOf(what: string, e: PlaylistEntryChange, resolve: { picture: (what: string, e: PictureChange) => string }): PlaylistEntry {
    const options = optionsOf(what, e.options)
    if (e.type === 'url') return { id: 0, type: 'url', image: null, url: checkUrl(what, e.url), options }
    return { id: 0, type: 'image', image: resolve.picture(what, e), url: null, options }
  }
}