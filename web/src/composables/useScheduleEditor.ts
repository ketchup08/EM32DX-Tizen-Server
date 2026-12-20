import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import { api, type PanelWithStatus, type Playlist, type RenderOptions, type SchedulerEntry, type SchedulerInput } from '../api'
import { onScreen } from '../panel-showing'
import { layered } from '../render-options'
import { draftProblem, entryInput, inOrder, schedulerInput, toDraft, type Draft, type EntryType } from '../scheduler-entries'

/*
 * Editing a panel's scheduler right in its list: one entry at a time in a
 * dialog (a new one, or one there is), saved alone (POST/PUT/DELETE of the
 * entry); the sleep saved with the scheduler as it is. Each change goes
 * through the page's `run`, so it says how it went and loads the panel again.
 * The list: the now entry on top, the next one to come, each one's thumbnail.
 */
export function useScheduleEditor(
  panelId: () => string,
  data: ComputedRef<PanelWithStatus | null>,
  run: (what: () => Promise<unknown>, done?: string) => Promise<boolean>,
) {
  /** The entry open in the dialog: its id (null: a new one) and the draft. */
  const open = ref<{ id: number | null; draft: Draft } | null>(null) as Ref<{ id: number | null; draft: Draft } | null>
  /** What the draft is missing before it can be saved. */
  const problem = computed(() => (open.value ? draftProblem(open.value.draft, stored) : null))
  /** The panel's playlists: what a playlist entry picks from, and the picture it brings next (its thumbnail). Only ever this panel's. */
  const loaded = ref<{ panelId: string; list: Playlist[] } | null>(null)
  const playlists = computed(() => (loaded.value?.panelId === panelId() ? loaded.value.list : []))

  const stored = (fileId: string) => !!data.value?.status.schedulerImages.some((i) => i.fileId === fileId)
  const entries = () => data.value?.status.scheduler.entries ?? []
  /** There is a now entry other than the one open. */
  const otherNow = computed(() => entries().some((e) => e.type === 'now' && e.id !== open.value?.id))

  function loadPlaylists() {
    const id = panelId()
    api
      .playlists(id, 1)
      .then((list) => (loaded.value = { panelId: id, list }))
      .catch(() => (loaded.value = { panelId: id, list: [] }))
  }
  // Again when a picture was taken or the scheduler changed: a playlist's next picture moves on.
  watch(
    () => data.value && [panelId(), data.value.status.state.shown, JSON.stringify(data.value.status.scheduler)].join('|'),
    (key) => key && loadPlaylists(),
    { immediate: true },
  )

  /** The time, a minute at a time: the order moves on as entries come. */
  const minute = ref(Date.now())
  const ticker = setInterval(() => (minute.value = Date.now()), 60_000)
  onScopeDispose(() => clearInterval(ticker))

  /** The entries as the list shows them: the now entry on top, the others in the order they come next. */
  const rows = computed(() => inOrder(entries(), minute.value))

  /**
   * The entry whose picture comes next: the now entry until its own picture
   * is on the screen (a new one waits while the panel shows the one before),
   * else the next picture entry by time (status.nextEntryId).
   */
  const nextId = computed(() => {
    const p = data.value
    if (!p) return null
    const now = p.status.scheduler.entries.find((e) => e.type === 'now')
    const onTheScreen = p.status.screen?.fileId ?? (onScreen(p) ? p.status.showing.image.fileId : null)
    if (now && now.image !== onTheScreen) return now.id
    return p.status.nextEntryId
  })

  /** An entry's thumbnail, with its options over the panel's: its picture, a url's last download, a playlist's next picture; null for none. */
  function thumbOf(entry: SchedulerEntry): { fileId: string; options: RenderOptions } | null {
    const p = data.value
    if (!p) return null
    const over = (fileId: string | null | undefined, ...more: RenderOptions[]) =>
      fileId ? { fileId, options: [entry.options, ...more].reduce((a, o) => layered(a, o), p.panel.options) } : null
    if (entry.type === 'image' || entry.type === 'now') return over(p.status.schedulerImages.some((i) => i.fileId === entry.image) ? entry.image : null)
    if (entry.type === 'url') return over(p.status.urlPictures.find((u) => u.url === entry.url)?.fileId)
    if (entry.type === 'playlist') {
      const list = playlists.value.find((l) => l.id === entry.playlist) ?? playlists.value[0]
      const next = list?.next[0]
      return next ? over(next.picture, next.entry.options) : null
    }
    return null
  }

  function edit(entry: SchedulerEntry) {
    open.value = { id: entry.id, draft: toDraft(entry) }
  }

  function add(type: EntryType) {
    open.value = { id: null, draft: toDraft({ type, cron: '0 7 * * *' }) }
  }

  async function save() {
    const at = open.value
    if (!at || problem.value) return
    const { entry, file } = entryInput(at.draft)
    const saved = await run(
      () => (at.id === null ? api.addEntry(panelId(), entry, file) : api.updateEntry(panelId(), at.id, entry, file)),
      at.id === null ? 'Entry added.' : 'Entry saved.',
    )
    if (saved) open.value = null
  }

  function remove(entry: SchedulerEntry) {
    return run(() => api.removeEntry(panelId(), entry.id), 'Entry removed.')
  }

  /** The sleep, saved with the scheduler's entries as they are. */
  function setStandby(standby: SchedulerInput['standby']) {
    const p = data.value
    if (!p || p.status.scheduler.standby === standby) return
    return run(
      () => api.setScheduler(panelId(), schedulerInput(p.status.scheduler.entries, standby)),
      standby === 'deep' ? 'Deep sleep: changes reach the panel at its next wake.' : 'Wi-Fi sleep: changes wake the panel at once.',
    )
  }

  return { open, problem, playlists, otherNow, rows, nextId, thumbOf, edit, add, save, remove, setStandby }
}
