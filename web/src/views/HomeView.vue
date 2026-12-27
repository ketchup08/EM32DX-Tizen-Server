<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, isPortrait, type PanelWithStatus, previewUrl } from '../api'
import Button from '../components/brutalist/Button.vue'
import Header from '../components/brutalist/Header.vue'
import Modal from '../components/brutalist/Modal.vue'
import Note from '../components/brutalist/Note.vue'
import PanelCard from '../components/brutalist/PanelCard.vue'
import InputField from '../components/brutalist/form/InputField.vue'
import { stashPicture } from '../pending-picture'
import { batteryLong, clock, dayOf, panelStatus, type PanelStatusKind } from '../panel-status'
import { layered } from '../render-options'
import type { FrameCardModel } from '../frame-card'
import { useStore } from '../store'

// The panels and the settings come from the store at the root, kept up to date live (store.ts).
const { panels, loaded, error: panelsError, settings, refreshPanel } = useStore()
const route = useRoute()
const router = useRouter()
const ownError = ref('')
const error = computed(() => ownError.value || panelsError.value)
const notice = ref('')

// ---- Adding a panel: a modal, opened here or by the sidebar's "+ Add panel" (?add=1).
const adding = computed(() => route.query.add !== undefined)
const form = reactive({ name: '', host: '', pin: '' })
const addError = ref('')
const saving = ref(false)

function openAdd() {
  void router.replace({ query: { ...route.query, add: '1' } })
}

function closeAdd() {
  addError.value = ''
  const query = { ...route.query }
  delete query.add
  void router.replace({ query })
}

async function add() {
  saving.value = true
  addError.value = ''
  try {
    const added = await api.addPanel({ ...form, pin: form.pin || null })
    Object.assign(form, { name: '', host: '', pin: '' })
    notice.value = `${added.panel.name} added: install the app from its page.`
    closeAdd()
  } catch (err) {
    addError.value = (err as Error).message
  } finally {
    saving.value = false
  }
}

// ---- A card's "Upload image": the picture opens in the panel page's entry dialog as a now entry, to
// set how it is shown before it is sent. ("Install app" in its place while the app is not installed.)
const fileInput = ref<HTMLInputElement | null>(null)
const uploadFor = ref<string | null>(null)
const uploading = ref<string | null>(null)
const isUploading = (name: string) => uploading.value === name

function pickUpload(frame: FrameCardModel) {
  uploadFor.value = frame.name
  fileInput.value?.click()
}

function upload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  const name = uploadFor.value
  input.value = ''
  uploadFor.value = null
  if (!file || !name) return
  stashPicture(file)
  void router.push({ name: 'panel-entry-new', params: { panel: name, type: 'now' } })
}

/** Points the frame's launcher at its app over MDC and starts it, by its name. */
async function install(name: string) {
  uploading.value = name
  ownError.value = ''
  notice.value = ''
  try {
    await api.install(name)
    notice.value = `${name} was pointed at the app and started it.`
  } catch (err) {
    ownError.value = (err as Error).message
  } finally {
    uploading.value = null
  }
}

/** After a Następne action: refresh this frame in the store, so the card's picture is the new one. */
async function refreshFrame(name: string) {
  await refreshPanel(name)
}

// ---- What each card shows.
function image(p: PanelWithStatus): string | undefined {
  const showing = p.status.showing
  if (showing.from === 'default') return undefined
  // About twice the size the card shows it at, for sharp high-DPI screens.
  return previewUrl(p.panel.name, showing.image.fileId, layered(p.panel.options, showing.options), isPortrait(p) ? 360 : 640)
}

function nextWhat(p: PanelWithStatus): string {
  const at = p.status.nextImageAt
  return at ? `picture entry · ${dayOf(at)}` : 'no picture entry ahead'
}

/** Each panel with its status, worked out once per render. */
const cards = computed(() => panels.value.map((p) => ({ p, status: panelStatus(p) })))

/**
 * The one card model, built once per frame: the same component for the main
 * frame and every further frame, identified by the frame's user-given name.
 */
const frames = computed<FrameCardModel[]>(() =>
  cards.value.map(({ p, status }) => {
    const showing = p.status.showing
    return {
      name: p.panel.name,
      image: showing ? image(p) : undefined,
      imageAlt: `Current image: ${showing?.image.title || 'picture'}`,
      title: showing?.image.title ?? '',
      kind: status.kind,
      label: status.label,
      detail: status.detail,
      battery: p.status.state.battery,
      batteryText: batteryLong(p),
      nextAt: clock(p.status.nextImageAt),
      nextWhat: nextWhat(p),
      href: `#/panels/${encodeURIComponent(p.panel.name)}`,
      busy: isUploading(p.panel.name),
      portrait: isPortrait(p),
      installed: !!p.status.state.installedAt,
      ip: p.panel.host,
    }
  }),
)

const subheader = computed(() => {
  if (!loaded.value) return 'Loading…'
  const n = panels.value.length
  if (!n) return 'No panels yet'
  // Only what asks to look: resting panels are the normal case.
  const count = (kind: PanelStatusKind) => cards.value.filter((c) => c.status.kind === kind).length
  const notes = [
    [count('late'), 'late'],
    [count('pending'), 'pending'],
    [count('setup'), 'not set up'],
  ]
    .filter(([k]) => k)
    .map(([k, what]) => `${k} ${what}`)
  return [`${n} ${n === 1 ? 'panel' : 'panels'}`, ...notes].join(' · ')
})
</script>

<template>
  <Header title="Your panels" :subheader="subheader">
    <template #aside>
      <Button variant="primary" icon="plus" @click="openAdd">Add panel</Button>
    </template>
  </Header>

  <div v-if="settings && !settings.publicUrl" class="callout callout--warn">
    <strong>Public URL not set.</strong>
    Set <code>PUBLIC_URL</code> to the address panels reach this server at (e.g. <code>http://192.168.1.10:37291</code>) and restart the
    server: panels need it to reach this server.
  </div>
  <div v-if="error" class="callout callout--bad" role="alert">{{ error }}</div>
  <div v-if="notice" class="callout" role="status">{{ notice }}</div>

  <div v-if="panels.length" class="grid">
    <PanelCard
      v-for="frame in frames"
      :key="frame.name"
      :frame="frame"
      @upload="pickUpload(frame)"
      @install="install(frame.name)"
      @changed="refreshFrame(frame.name)"
    />
  </div>

  <div v-else-if="loaded" class="empty">
    <p class="empty__title">No panels yet</p>
    <Note>Add a frame by its address on your network; then install the app from its page.</Note>
    <Button variant="primary" icon="plus" @click="openAdd">Add panel</Button>
  </div>

  <input ref="fileInput" class="sr-only" type="file" accept="image/png,image/jpeg" tabindex="-1" aria-hidden="true" @change="upload" />

  <Modal v-if="adding" title="Add panel" @close="closeAdd">
    <form id="add-panel-form" class="add-form" @submit.prevent="add">
      <InputField v-model="form.name" label="Name" placeholder="Living room" required />
      <InputField v-model="form.host" label="Address" placeholder="192.168.1.50" required />
      <InputField
        v-model="form.pin"
        label="MDC PIN"
        type="password"
        placeholder="0000"
        autocomplete="off"
        footer="The panel's MDC PIN, for installing the app and setting the screen."
      />
      <p v-if="addError" class="callout callout--bad" role="alert">{{ addError }}</p>
    </form>
    <template #footer>
      <Button variant="primary" type="submit" form="add-panel-form" :disabled="saving">Add panel</Button>
      <Button @click="closeAdd">Cancel</Button>
    </template>
  </Modal>
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.head {
  margin-bottom: $space-5;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: $space-5;
  align-items: stretch;
}

.callout {
  margin: 0 0 $space-4;
  padding: $space-3 $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  font-size: $fs-body;
  font-weight: 700;

  &--warn {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--ink);
  }

  &--bad {
    border-color: #c62828;
    color: #c62828;
  }

  code {
    font-weight: 900;
  }
}

.empty {
  display: grid;
  justify-items: start;
  gap: $space-3;
  padding: $space-5;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
}

.empty__title {
  margin: 0;
  font-size: $fs-title;
  font-weight: 900;
  text-transform: uppercase;
}

.add-form {
  display: grid;
  gap: $space-4;

  .callout {
    margin: 0;
  }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
