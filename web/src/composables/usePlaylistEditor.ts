import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { api, type PanelWithStatus, type Playlist, type PlaylistInput, type RenderOptions } from '../api'
import { draftProblem, toDraft, type Draft } from '../scheduler-entries'

/**
 * Editing a panel's playlists (the Playlists card): a new one by its name, one
 * removed, and one at a time in a dialog, its name and pictures in order,
 * saved as a whole (PUT: the entries replace all there were and its rotation
 * starts over). New pictures go along in the same request. Each change goes
 * through the page's `run`; the playlists as changed come back live (usePlaylists).
 * Randomize saves the draft and asks the server for a new, random order
 * (POST .../shuffle), then the draft follows it. One picture of it is edited
 * in a dialog of its own, over the playlist's: the scheduler's picture dialog
 * (EntryModal), its draft a scheduler draft; applied, it goes back into the
 * playlist's draft. The draft marks the picture the playlist shows once saved
 * (the one it shows now, to begin with); on the card, each playlist steps
 * forward or back (POST .../step).
 */

/** One picture of a playlist being edited: a stored one, a new file, or a URL (downloaded anew each time). */
export interface PlaylistDraftEntry {
  /** For the list's keys: stable while moved around. */
  key: number
  type: 'image' | 'url'
  image: string | null
  file: File | null
  url: string
  options: RenderOptions
}

export interface PlaylistDraft {
  id: number
  name: string
  entries: PlaylistDraftEntry[]
  /** The picture the playlist shows once saved (its entry's key); null, or one taken out: the first. */
  activeKey: number | null
}

/** The draft's active picture: its place in the entries (the first when none is marked); -1 for an empty draft. */
export function activeIndex(draft: PlaylistDraft): number {
  const at = draft.entries.findIndex((e) => e.key === draft.activeKey)
  return at >= 0 ? at : draft.entries.length ? 0 : -1
}

let keys = 0

export function usePlaylistEditor(
  panelId: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  playlists: ComputedRef<Playlist[]>,
  run: (what: () => Promise<unknown>, done?: string) => Promise<boolean>,
) {
  const open = ref<PlaylistDraft | null>(null) as Ref<PlaylistDraft | null>
  /** The picture open in its own dialog: its place in the playlist (null: a new one, added at the end) and its draft. */
  const picture = ref<{ index: number | null; draft: Draft } | null>(null) as Ref<{ index: number | null; draft: Draft } | null>
  /** What the picture's draft is missing before it can be applied. A stored picture of a playlist is always there. */
  const pictureProblem = computed(() => (picture.value ? draftProblem(picture.value.draft, () => true) : null))
  const newName = ref('')

  /** What the draft is missing before it can be saved. */
  const problem = computed(() => {
    const d = open.value
    if (!d) return null
    if (!d.name.trim()) return 'Give the playlist a name.'
    if (d.entries.some((e) => e.type === 'url' && !e.url.trim())) return 'Every picture from URL needs its URL.'
    return null
  })

  /** How many scheduler entries show the playlist: those that pick it, and for the first also those that pick none (or one that is gone). */
  function shownBy(list: Playlist): number {
    const ids = new Set(playlists.value.map((p) => p.id))
    const first = playlists.value[0]?.id
    return (data.value?.status.scheduler.entries ?? []).filter(
      (e) => e.type === 'playlist' && (e.playlist === list.id || (list.id === first && (e.playlist === null || !ids.has(e.playlist)))),
    ).length
  }

  function edit(list: Playlist) {
    picture.value = null
    const entries = list.entries.map((e) => ({
      key: ++keys,
      type: e.type,
      image: e.image,
      file: null,
      url: e.url ?? '',
      options: JSON.parse(JSON.stringify(e.options)) as RenderOptions,
    }))
    open.value = { id: list.id, name: list.name, entries, activeKey: list.active === null ? null : (entries[list.active]?.key ?? null) }
  }

  /** The draft's picture at `i` marked as the one the playlist shows once saved. */
  function setActive(i: number) {
    const d = open.value
    const e = d?.entries[i]
    if (d && e) d.activeKey = e.key
  }

  /** The playlist one picture forward (1) or back (-1) from the one it shows now; the panel gets it at its next question. */
  function step(list: Playlist, by: 1 | -1) {
    return run(() => api.stepPlaylist(panelId(), list.id, by))
  }

  /** A new, empty playlist, opened to add its pictures. */
  async function create() {
    const name = newName.value.trim()
    if (!name) return
    let made: Playlist | null = null
    const done = await run(async () => {
      made = await api.createPlaylist(panelId(), name)
    }, `Playlist ${name} added.`)
    if (!done) return
    newName.value = ''
    // The new playlist as the server answered: the store may not have it yet.
    if (made) edit(made)
  }

  function remove(list: Playlist) {
    const others = shownBy(list)
    const what = others ? ` The ${others === 1 ? 'entry' : `${others} entries`} showing it show the first playlist instead.` : ''
    if (!confirm(`Remove the playlist ${list.name}?${what}`)) return
    return run(() => api.removePlaylist(panelId(), list.id), `Playlist ${list.name} removed.`)
  }

  function addPicture(file: File) {
    open.value?.entries.push({ key: ++keys, type: 'image', image: null, file, url: '', options: {} })
  }

  /** A new picture from a URL: its dialog opened, it is added when applied. */
  function addUrl() {
    picture.value = { index: null, draft: toDraft({ type: 'url' }) }
  }

  function editPicture(i: number) {
    const e = open.value?.entries[i]
    if (!e) return
    const draft = toDraft({ type: e.type, image: e.image, url: e.url, options: e.options })
    draft.picture.file = e.file
    picture.value = { index: i, draft }
  }

  /** The picture's dialog into the playlist's draft: the picture there changed, or a new one at the end. */
  function applyPicture() {
    const at = picture.value
    const entries = open.value?.entries
    if (!at || !entries || pictureProblem.value) return
    const d = at.draft
    const type = d.type === 'url' ? 'url' : 'image'
    const changes = {
      type,
      image: type === 'image' && !d.picture.file ? d.picture.image : null,
      file: type === 'image' ? d.picture.file : null,
      url: type === 'url' ? d.url.trim() : '',
      options: d.picture.options,
    } as const
    const there = at.index === null ? undefined : entries[at.index]
    if (there) Object.assign(there, changes)
    else entries.push({ key: ++keys, ...changes })
    picture.value = null
  }

  function move(i: number, by: -1 | 1) {
    const entries = open.value?.entries
    if (!entries || !entries[i + by]) return
    ;[entries[i], entries[i + by]] = [entries[i + by]!, entries[i]!]
  }

  function drop(i: number) {
    open.value?.entries.splice(i, 1)
  }

  /**
   * Saves the draft (its name and its pictures, new files included); the
   * dialog stays open, so another action can follow (randomize). The playlist
   * as the server saved it, or null when the draft is incomplete or the save
   * failed.
   */
  async function persist(notice?: string): Promise<Playlist | null> {
    const d = open.value
    if (!d || problem.value) return null
    const files: File[] = []
    const entries: PlaylistInput['entries'] = d.entries.map((e) => {
      if (e.type === 'url') return { type: 'url', url: e.url.trim(), options: e.options }
      if (e.file) {
        files.push(e.file)
        return { type: 'image', upload: files.length - 1, options: e.options }
      }
      return { type: 'image', image: e.image, options: e.options }
    })
    let saved: Playlist | null = null
    const ok = await run(async () => {
      saved = await api.setPlaylist(panelId(), d.id, { name: d.name.trim(), entries, active: Math.max(activeIndex(d), 0) }, files)
    }, notice)
    return ok ? saved : null
  }

  async function save() {
    const d = open.value
    if (!d) return
    const at = activeIndex(d)
    if (await persist(`Playlist ${d.name.trim()} saved${at >= 0 ? `: it shows picture ${at + 1} of ${d.entries.length}` : ''}.`)) open.value = null
  }

  /**
   * The playlist's pictures in a new, random order: the editor's changes are
   * saved first (so the server shuffles exactly what is shown, new pictures
   * included), then the server picks the order and the draft follows it. The
   * rotation starts over, as after a save. The server's answers are used, not
   * the store: the live update may not have arrived yet.
   */
  async function shuffle() {
    const d = open.value
    if (!d) return
    const saved = await persist()
    if (!saved) return
    // The draft as saved: its new files are stored pictures now, so should the
    // shuffle fail, saving again does not upload them twice.
    if (open.value?.id === saved.id) edit(saved)
    let next: Playlist | null = null
    const ok = await run(async () => {
      next = await api.shufflePlaylist(panelId(), saved.id)
    }, `Playlist ${saved.name} randomized: it starts over at its first picture.`)
    if (ok && next && open.value?.id === saved.id) edit(next)
  }

  return { open, newName, problem, picture, pictureProblem, shownBy, edit, create, remove, addPicture, addUrl, editPicture, applyPicture, move, shuffle, drop, save, setActive, step }
}
