import { computed, reactive, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { api } from '../api'
import { usePanels } from '../panels'

/*
 * What a panel's page does to the panel: wake it, set the now picture, edit
 * it. One action at a time (`busy`); each says how it went (`notice` or
 * `error`) and then loads the panel again into the store (panels.ts), which
 * every view reads.
 */
export function usePanelActions(id: MaybeRefOrGetter<string>) {
  const store = usePanels()
  const panelId = computed(() => toValue(id))

  /** The panel with its status, from the store, kept up to date live. */
  const data = computed(() => store.panels.value.find((p) => p.panel.id === panelId.value) ?? null)
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')

  /** Loads the panel again; an error is shown, not thrown. */
  async function load(): Promise<void> {
    try {
      await store.refresh(panelId.value)
    } catch (err) {
      error.value = (err as Error).message
    }
  }

  /** Runs an action, says `done` once it went through, and loads the panel again. */
  async function run(what: () => Promise<unknown>, done?: string): Promise<boolean> {
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      await what()
      if (done) notice.value = done
      await load()
      return true
    } catch (err) {
      error.value = (err as Error).message
      return false
    } finally {
      busy.value = false
    }
  }

  function wake() {
    return run(() => api.wake(panelId.value), 'Waking the panel: magic packets go out until its app asks.')
  }

  /** A picture shown from the next wake until the next picture entry: the scheduler's now entry, added on its own. */
  function showNow(file: File) {
    return run(() => api.addEntry(panelId.value, { type: 'now' }, file), 'Picture set: the panel shows it from its next wake until the next picture entry.')
  }

  // ---- Editing the panel: name, address, PIN (empty: keep the stored one).

  const editing = ref(false)
  const form = reactive({ name: '', host: '', pin: '' })

  function edit() {
    const p = data.value?.panel
    if (!p) return
    Object.assign(form, { name: p.name, host: p.host, pin: '' })
    error.value = ''
    editing.value = true
  }

  async function save() {
    const saved = await run(
      () => api.updatePanel(panelId.value, { name: form.name, host: form.host, pin: form.pin === '' ? undefined : form.pin }),
      'Saved.',
    )
    if (saved) editing.value = false
  }

  return { data, busy, error, notice, load, run, wake, showNow, editing, form, edit, save }
}
