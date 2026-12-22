import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { api, type PanelWithStatus, type Playlist, type PlaylistInput, type RenderOptions } from '../api'
import { draftProblem, toDraft, type Draft } from '../scheduler-entries'

/*
 * Editing a panel's playlists (the Playlists card): a new one by its name, one
 * removed, and one at a time in a dialog, its name and pictures in order,
 * saved as a whole (PUT: the entries replace all there were and its rotation
 * starts over). New pictures go along in the same request. Each change goes
 * through the page's `run`, and the playlists load again (usePlaylists).
 * One picture of it is edited in a dialog of its own, over the playlist's:
 * the scheduler's picture dialog (EntryModal), its draft a scheduler draft;
 * applied, it goes back into the playlist's draft.
 */

/** One picture of a playlist being edited: a stored one, a new file, or a URL (downloaded anew each time). */
export interface PlaylistDraftEntry {
  /** For the list's keys: stable while moved around. */
  key: number
  /** The picture's id in the playlist (0: a new one, not in the playlist yet). */
  id: number
  type: 'image' | 'url'
  image: string | null
  file: File | null
  url: string
  options: RenderOptions
}

/**
 * The id of the entry a playlist shows right now, from its rotation position:
 * the entry at the cursor when nothing was taken since the last save, else the
 * one before it (the cursor is the next picture to take) — as
 * PlaylistRotation.peek. Null for an empty playlist.
 */
export function currentEntryId(
  list: { entries: { id: number }[]; cursor: number; lastTakenAt: string | null },
): number | null {
  if (list.entries.length === 0) return null
  const at = list.lastTakenAt === null ? list.cursor : list.cursor - 1
  const position = ((at % list.entries.length) + list.entries.length) % list.entries.length
  return list.entries[position]!.id
}

export interface PlaylistDraft {
  id: number
  name: string
  entries: PlaylistDraftEntry[]
}

let keys = 0

export function usePlaylistEditor(
  panelId: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  playlists: ComputedRef<Playlist[]>,
  reload: () => Promise<void>,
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
    open.value = {
      id: list.id,
      name: list.name,
      entries: list.entries.map((e) => ({
        key: ++keys,
        id: e.id,
        type: e.type,
        image: e.image,
        file: null,
        url: e.url ?? '',
        options: JSON.parse(JSON.stringify(e.options)) as RenderOptions,
      })),
    }
  }

  /** A new, empty playlist, opened to add its pictures. */
  async function create() {
    const name = newName.value.trim()
    if (!name) return
    let made: Playlist | null = null
    const done = await run(async () => {
      made = await api.createPlaylist(panelId(), name)
      await reload()
    }, `Playlist ${name} added.`)
    if (!done) return
    newName.value = ''
    const list = playlists.value.find((p) => p.id === (made as Playlist | null)?.id)
    if (list) edit(list)
  }

  function remove(list: Playlist) {
    const others = shownBy(list)
    const what = others ? ` The ${others === 1 ? 'entry' : `${others} entries`} showing it show the first playlist instead.` : ''
    if (!confirm(`Remove the playlist ${list.name}?${what}`)) return
    return run(async () => {
      await api.removePlaylist(panelId(), list.id)
      await reload()
    }, `Playlist ${list.name} removed.`)
  }

  function addPicture(file: File) {
    open.value?.entries.push({ key: ++keys, id: 0, type: 'image', image: null, file, url: '', options: {} })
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
    else entries.push({ key: ++keys, id: 0, ...changes })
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

  async function save() {
    const d = open.value
    if (!d || problem.value) return
    const files: File[] = []
    const entries: PlaylistInput['entries'] = d.entries.map((e) => {
      if (e.type === 'url') return { type: 'url', url: e.url.trim(), options: e.options }
      if (e.file) {
        files.push(e.file)
        return { type: 'image', upload: files.length - 1, options: e.options }
      }
      return { type: 'image', image: e.image, options: e.options }
    })
    const saved = await run(async () => {
      await api.setPlaylist(panelId(), d.id, { name: d.name.trim(), entries }, files)
      await reload()
    }, `Playlist ${d.name.trim()} saved: it starts over at its first picture.`)
    if (saved) open.value = null
  }

  /** The id of the entry the open playlist shows right now, for the ledger's highlight (null: none open, or the playlist has no pictures). */
  const activeEntryId = computed(() => {
    const draft = open.value
    if (!draft) return null
    const list = playlists.value.find((p) => p.id === draft.id)
    return list ? currentEntryId(list) : null
  })

  return { open, newName, problem, picture, pictureProblem, shownBy, edit, create, remove, addPicture, addUrl, editPicture, applyPicture, move, drop, save, activeEntryId }
}
