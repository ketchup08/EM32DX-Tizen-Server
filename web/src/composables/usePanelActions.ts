import { computed, reactive, ref, toRaw, toValue, type MaybeRefOrGetter } from 'vue'
import { api, liftForLux, ROTATION_LABELS, SETTABLE_ROTATIONS, type RenderOptions, type SettableRotation } from '../api'
import { canonical } from '../../../src/lib/canonical'
import { valueAt } from '../render-options'
import { useStore } from '../store'

/*
 * What a panel's page does to the panel: wake it, set the now picture, edit
 * it, install its app. One action at a time (`busy`); each says how it went
 * (`notice` or `error`). What it changed comes back over the WebSocket into
 * the store (store.ts), which every view reads.
 */
export function usePanelActions(id: MaybeRefOrGetter<string>) {
  const store = useStore()
  const panelId = computed(() => toValue(id))

  /** The panel with its status, from the store, kept up to date live. */
  const data = store.panel(() => panelId.value)
  /** Everything is loaded and there is no such panel (removed, or a wrong link). */
  const missing = computed(() => store.loaded.value && !data.value)
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')

  /** Runs an action and says `done` once it went through. */
  async function run(what: () => Promise<unknown>, done?: string): Promise<boolean> {
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      await what()
      if (done) notice.value = done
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

  // ---- Editing the panel: name, address, PIN (empty: keep the stored one),
  // its render options, and the screen's rotation (set over MDC, on its own).

  const editing = ref(false)
  const form = reactive<{ name: string; host: string; pin: string; options: RenderOptions; rotation: SettableRotation | null }>({
    name: '',
    host: '',
    pin: '',
    options: {},
    rotation: null,
  })
  /** The lift the light typed gives: 0, none. */
  const formLift = computed(() => liftForLux((valueAt(form.options, 'lift.roomLux') as number | null | undefined) ?? null))

  /** Whether the signing certificates are there, which installing needs (null: not known yet). */
  const certsPresent = computed(() => store.certificates.value?.present ?? null)

  /** Points the panel's launcher at its app over MDC and starts it: with the stored address and PIN. */
  function install() {
    return run(() => api.install(panelId.value), 'The panel was pointed at the app and started it.')
  }

  function edit() {
    const p = data.value?.panel
    if (!p) return
    Object.assign(form, {
      name: p.name,
      host: p.host,
      pin: '',
      options: structuredClone(toRaw(p.options ?? {})),
      rotation: (SETTABLE_ROTATIONS as readonly number[]).includes(p.rotation ?? -1) ? (p.rotation as SettableRotation) : null,
    })
    error.value = ''
    editing.value = true
  }

  /**
   * Saves the panel, then turns the screen if another rotation was picked:
   * that goes over MDC and can fail on its own (the panel asleep), with the
   * rest saved.
   */
  async function save() {
    const p = data.value?.panel
    if (!p) return
    const turn = form.rotation !== null && form.rotation !== p.rotation ? form.rotation : null
    const redraw = turn !== null || canonical(form.options) !== canonical(p.options ?? {})
    const saved = await run(async () => {
      await api.updatePanel(panelId.value, {
        name: form.name,
        host: form.host,
        pin: form.pin === '' ? undefined : form.pin,
        options: form.options,
      })
      if (turn !== null) await api.setRotation(panelId.value, turn)
    }, [
      'Saved',
      redraw && formLift.value > 0 ? `: dark tones lifted ${formLift.value}` : '',
      turn !== null ? `; screen set to ${ROTATION_LABELS[turn].toLowerCase()}` : '',
      redraw ? '. The panel draws its picture again when it next asks.' : '.',
    ].join(''))
    if (saved) editing.value = false
  }

  return { data, missing, busy, error, notice, run, wake, showNow, editing, form, formLift, edit, save, certsPresent, install }
}
