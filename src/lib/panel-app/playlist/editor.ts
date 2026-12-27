import { randomInt } from 'node:crypto'
import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkUrl, intake, optionsOf, type PictureChange } from '../pictures/source.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { activePosition, MAX_PLAYLIST_NAME, type Orientation, type Playlist, type PlaylistEntry } from './model.js'
import { shuffleEntries } from './shuffle.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * The playlists as the web UI edits them, with the new pictures a change
 * brings: every entry is checked before anything is stored, exactly as the
 * scheduler's are (the picture part is shared; pictures/source.ts). Stored by
 * PlaylistRepo, which keeps each panel at the picture it shows. Each edit
 * announces `playlistChanged`, which the panel app's wiring (context.ts)
 * turns into pruned pictures and fresh url pictures. A panel moved by hand
 * within a playlist (step) is that panel's alone.
 */

/** One entry as it is saved: where its picture comes from, and how it is shown. */
export interface PlaylistEntryChange extends PictureChange {
  type: PlaylistEntry['type']
  /** In a whole playlist saved: the entry this one was; a new one without. */
  id?: number | undefined
}

/** A playlist as it is saved: its name (unique), its orientation (left out: as it is), and its entries in order. */
export interface PlaylistChange {
  name: string
  orientation?: Orientation | undefined
  entries: PlaylistEntryChange[]
}

export class PlaylistEditor {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly transaction: Transaction,
    private readonly pictures: PictureLibrary,
    private readonly events: PanelEvents,
  ) {}

  /** The playlists, oldest first. */
  list(): Playlist[] {
    return this.repo.list()
  }

  /** One playlist; throws NoSuchEntry when there is none such. */
  get(playlistId: number): Playlist {
    const playlist = this.repo.get(playlistId)
    if (!playlist) throw new NoSuchEntry(`no playlist ${playlistId}`)
    return playlist
  }

  /** A playlist's entries, in order. */
  entries(playlist: Pick<Playlist, 'id'>): PlaylistEntry[] {
    return this.repo.entries(playlist.id)
  }

  /** A new, empty playlist: the one the web UI opens to add its first entries. */
  create(name: string, orientation: Orientation = 'landscape'): Playlist {
    const playlist = this.repo.create(this.checkName(name, null), orientation)
    this.changed('a new playlist')
    return playlist
  }

  /**
   * A playlist and its entries removed; the scheduler entries that showed it
   * pick none, so the schedulers of their panels changed too and say so.
   */
  remove(playlistId: number): void {
    const playlist = this.get(playlistId)
    const panels = this.repo.pickedBy(playlistId)
    this.repo.remove(playlistId)
    const what = `the removed playlist ${playlist.name}`
    this.changed(what)
    for (const panelId of panels) this.events.emit({ type: 'schedulerChanged', panelId, what })
  }

  /**
   * Saves the whole playlist (its name — a new one renames it —, its
   * orientation and its entries) and its new pictures, in one step. An entry with the `id` of one
   * there was changes that one; the others are new, and those left out go.
   * Every panel stays at the picture it shows (moveCursor).
   */
  replace(playlistId: number, input: PlaylistChange, pictures: NewPicture[] = []): Playlist {
    const { orientation: before } = this.get(playlistId)
    const saved: Playlist = { id: playlistId, name: this.checkName(input.name, playlistId), orientation: input.orientation ?? before }
    const resolve = intake(this.pictures, null, pictures)
    const entries = input.entries.map((e, i) => ({ ...this.entryOf(`entry ${i + 1}`, e, resolve), id: e.id ?? 0 }))
    this.transaction(() => {
      resolve.store()
      this.repo.replace(playlistId, entries)
      this.repo.describe(playlistId, saved)
    })
    this.changed(`the playlist ${saved.name}`)
    return saved
  }

  /**
   * The panel moved one picture forward (1) or back (-1) in the playlist from
   * the one it shows now, wrapping around: it shows that one from its next
   * question, and goes on from there. Other panels stay where they are; an
   * empty playlist has nowhere to go.
   */
  step(panelId: string, playlistId: number, by: -1 | 1): void {
    const playlist = this.get(playlistId)
    const ids = this.repo.entries(playlistId, panelId).map((e) => e.id)
    const active = activePosition(this.repo.cursor(panelId, playlistId), ids)
    if (active === null) return
    const position = (active + by + ids.length) % ids.length
    this.repo.showFrom(panelId, playlistId, position)
    this.events.emit({ type: 'playlistStepped', panelId, what: `the playlist ${playlist.name} ${by > 0 ? 'forward' : 'back'} to picture ${position + 1}` })
  }

  /**
   * An entry left out the next time the panel comes to it, or not after all
   * (`skip` false). It keeps its place: the pictures after it come earlier,
   * and it is back the time after. What the panel shows now stays, and other
   * panels are not affected. The last one left cannot be skipped.
   */
  skip(panelId: string, playlistId: number, entryId: number, skip: boolean): void {
    const playlist = this.get(playlistId)
    const ids = this.repo.entries(playlistId).map((e) => e.id)
    if (!ids.includes(entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    const { cursor, lastTakenAt, skipped } = this.repo.cursor(panelId, playlistId)
    const others = skipped.filter((id) => id !== entryId)
    if (skip && others.length >= ids.length - 1) throw new InvalidInput('one picture of the playlist has to be left to show')
    this.repo.setCursor(panelId, playlistId, cursor, lastTakenAt, skip ? [...others, entryId] : others)
    this.events.emit({ type: 'playlistStepped', panelId, what: `the playlist ${playlist.name}: picture ${ids.indexOf(entryId) + 1} ${skip ? 'skipped once' : 'not skipped after all'}` })
  }

  /**
   * The panel shows the playlist in a random order of its own, a new one each
   * time this is set, or in the playlist's order. It stays at the picture it
   * shows and goes on from there; other panels are not affected.
   */
  setRandom(panelId: string, playlistId: number, random: boolean): void {
    const playlist = this.get(playlistId)
    this.repo.setOrder(panelId, playlistId, random ? randomInt(2 ** 31) : null)
    this.events.emit({ type: 'playlistStepped', panelId, what: `the playlist ${playlist.name} in ${random ? 'a random' : 'its own'} order` })
  }

  /**
   * The playlist's entries in a new, random order — the server picks it, not
   * the client — keeping every entry and its id; every panel stays at the
   * picture it shows and goes on from there in the new order.
   */
  shuffle(playlistId: number): Playlist {
    const playlist = this.get(playlistId)
    const entries = this.repo.entries(playlistId)
    if (entries.length > 1) this.repo.reorder(playlistId, shuffleEntries(entries).map((e) => e.id))
    this.changed(`the playlist ${playlist.name} randomized`)
    return playlist
  }

  /** Adds one entry at the end of the playlist (with its new picture, if it brings one); the entry. */
  addEntry(playlistId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.get(playlistId)
    const resolve = intake(this.pictures, null, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    const id = this.transaction(() => {
      resolve.store()
      return this.repo.append(playlistId, entry)
    })
    this.changed(`a new entry in the playlist ${playlist.name}`)
    return { ...entry, id }
  }

  /** Changes one entry of the playlist, in its place (with its new picture, if it brings one). */
  changeEntry(playlistId: number, entryId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const playlist = this.get(playlistId)
    if (!this.repo.entries(playlistId).some((e) => e.id === entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    const resolve = intake(this.pictures, null, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    this.transaction(() => {
      resolve.store()
      this.repo.update(playlistId, entryId, entry)
    })
    this.changed(`a changed entry in the playlist ${playlist.name}`)
    return { ...entry, id: entryId }
  }

  /** One entry removed from the playlist; throws when there was no such entry. */
  removeEntry(playlistId: number, entryId: number): void {
    const playlist = this.get(playlistId)
    if (!this.repo.removeEntry(playlistId, entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    this.changed(`a removed entry in the playlist ${playlist.name}`)
  }

  /** A playlist name as it is stored: not blank, not too long, and not another playlist's (ignoring case). */
  private checkName(name: string, exceptId: number | null): string {
    const trimmed = name.trim()
    if (!trimmed) throw new InvalidInput('a playlist needs a name')
    if (trimmed.length > MAX_PLAYLIST_NAME) throw new InvalidInput(`a playlist name of at most ${MAX_PLAYLIST_NAME} characters`)
    const taken = this.repo.list().some((p) => p.id !== exceptId && p.name.toLowerCase() === trimmed.toLowerCase())
    if (taken) throw new InvalidInput(`a playlist named ${trimmed} already exists`)
    return trimmed
  }

  private changed(what: string): void {
    this.events.emit({ type: 'playlistChanged', what })
  }

  private entryOf(what: string, e: PlaylistEntryChange, resolve: { picture: (what: string, e: PictureChange) => string }): PlaylistEntry {
    const options = optionsOf(what, e.options)
    if (e.type === 'url') return { id: 0, type: 'url', image: null, url: checkUrl(what, e.url), options }
    return { id: 0, type: 'image', image: resolve.picture(what, e), url: null, options }
  }
}
