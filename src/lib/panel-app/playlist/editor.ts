import { InvalidInput, NoSuchEntry } from '../errors.js'
import type { PanelEvents } from '../events.js'
import { checkUrl, intake, optionsOf, type PictureChange } from '../pictures/source.js'
import type { NewPicture, PictureLibrary } from '../pictures/library.js'
import { MAX_PLAYLIST_ENTRIES, type PlaylistEntry } from './model.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { Transaction } from '../store/transaction.js'

/*
 * A panel's playlist as the web UI edits it, with the new pictures a change
 * brings: every entry is checked before anything is stored, exactly as the
 * scheduler's are (the picture part is shared; pictures/source.ts). Stored by
 * PlaylistRepo; each edit announces `playlistChanged`, which the panel app's
 * wiring (context.ts) turns into a pruned library and fresh url pictures.
 */

/** One entry as it is saved: where its picture comes from, and how it is shown. */
export interface PlaylistEntryChange extends PictureChange {
  type: PlaylistEntry['type']
}

/** A playlist as it is saved: the entries, in order. */
export interface PlaylistChange {
  entries: PlaylistEntryChange[]
}

export class PlaylistEditor {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly transaction: Transaction,
    private readonly pictures: PictureLibrary,
    private readonly events: PanelEvents,
  ) {}

  get(panelId: string): PlaylistEntry[] {
    return this.repo.get(panelId)
  }

  /**
   * Saves the whole playlist and its new pictures, in one step; the entries
   * replace all there were (new ids, the rotation starts over, nothing taken
   * yet — the panel takes the first entry at its next fresh wake while a
   * playlist entry is current).
   */
  replace(panelId: string, input: PlaylistChange, pictures: NewPicture[] = []): PlaylistEntry[] {
    if (input.entries.length > MAX_PLAYLIST_ENTRIES) throw new InvalidInput(`at most ${MAX_PLAYLIST_ENTRIES} entries`)
    const resolve = intake(this.pictures, panelId, pictures)
    const entries = input.entries.map((e, i) => this.entryOf(`entry ${i + 1}`, e, resolve))
    this.transaction(() => {
      resolve.store()
      this.repo.replace(panelId, entries)
    })
    this.changed(panelId, 'its new playlist')
    return this.repo.get(panelId)
  }

  /** Adds one entry at the end (with its new picture, if it brings one); its new id. */
  add(panelId: string, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    if (this.repo.get(panelId).length >= MAX_PLAYLIST_ENTRIES) throw new InvalidInput(`at most ${MAX_PLAYLIST_ENTRIES} entries`)
    const resolve = intake(this.pictures, panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    const id = this.transaction(() => {
      resolve.store()
      return this.repo.append(panelId, entry)
    })
    this.changed(panelId, 'a new playlist entry')
    return { ...entry, id }
  }

  /** Changes one entry, in its place (with its new picture, if it brings one). */
  change(panelId: string, entryId: number, input: PlaylistEntryChange, pictures: NewPicture[] = []): PlaylistEntry {
    const old = this.repo.get(panelId).find((e) => e.id === entryId)
    if (!old) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    const resolve = intake(this.pictures, panelId, pictures)
    const entry = this.entryOf('the entry', input, resolve)
    this.transaction(() => {
      resolve.store()
      this.repo.update(panelId, entryId, entry)
    })
    this.changed(panelId, 'a changed playlist entry')
    return { ...entry, id: entryId }
  }

  /** One entry removed; throws when there was no such entry. */
  remove(panelId: string, entryId: number): void {
    if (!this.repo.remove(panelId, entryId)) throw new NoSuchEntry(`no playlist entry ${entryId}`)
    this.changed(panelId, 'a removed playlist entry')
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