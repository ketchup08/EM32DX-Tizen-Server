<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, isPortrait, type PanelWithStatus, previewUrl, type Settings } from '../api'
import Button from '../components/brutalist/Button.vue'
import Header from '../components/brutalist/Header.vue'
import Modal from '../components/brutalist/Modal.vue'
import Note from '../components/brutalist/Note.vue'
import PanelCard from '../components/brutalist/PanelCard.vue'
import InputField from '../components/brutalist/form/InputField.vue'
import { batteryLong, clock, dayOf, panelStatus, type PanelStatusKind } from '../panel-status'
import { usePanels } from '../panels'
import { layered } from '../render-options'

// The panels come from the store at the root, kept up to date live (panels.ts).
const { panels, loaded, error: panelsError, refresh } = usePanels()
const route = useRoute()
const router = useRouter()
const settings = ref<Settings | null>(null)
const ownError = ref('')
const error = computed(() => ownError.value || panelsError.value)
const notice = ref('')

async function loadSettings() {
  try {
    settings.value = await api.settings()
  } catch (err) {
    ownError.value = (err as Error).message
  }
}
onMounted(loadSettings)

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
    await refresh(added.panel.id)
    notice.value = `${added.panel.name} added: install the app from its page.`
    closeAdd()
  } catch (err) {
    addError.value = (err as Error).message
  } finally {
    saving.value = false
  }
}

// ---- A card's "Upload image": the picture becomes the scheduler's now entry, as on the panel's page.
// ("Install app" in its place while the app is not installed.)
const fileInput = ref<HTMLInputElement | null>(null)
const uploadFor = ref<PanelWithStatus | null>(null)
const uploading = ref<string | null>(null)

function pickUpload(p: PanelWithStatus) {
  uploadFor.value = p
  fileInput.value?.click()
}

async function upload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  const p = uploadFor.value
  input.value = ''
  if (!file || !p) return
  uploading.value = p.panel.id
  ownError.value = ''
  notice.value = ''
  try {
    await api.addEntry(p.panel.id, { type: 'now' }, file)
    await refresh(p.panel.id)
    notice.value = `Picture set on ${p.panel.name}: it shows from the panel's next wake until the next picture entry.`
  } catch (err) {
    ownError.value = (err as Error).message
  } finally {
    uploading.value = null
  }
}

/** Points the panel's launcher at its app over MDC and starts it, as on the panel's page. */
async function install(p: PanelWithStatus) {
  uploading.value = p.panel.id
  ownError.value = ''
  notice.value = ''
  try {
    await api.install(p.panel.id)
    await refresh(p.panel.id)
    notice.value = `${p.panel.name} was pointed at the app and started it.`
  } catch (err) {
    ownError.value = (err as Error).message
  } finally {
    uploading.value = null
  }
}

// ---- What each card shows.
function image(p: PanelWithStatus): string | undefined {
  const showing = p.status.showing
  if (showing.from === 'default') return undefined
  // About twice the size the card shows it at, for sharp high-DPI screens.
  return previewUrl(p.panel.id, showing.image.fileId, layered(p.panel.options, showing.options), isPortrait(p) ? 360 : 640)
}

function nextWhat(p: PanelWithStatus): string {
  const at = p.status.nextImageAt
  return at ? `picture entry · ${dayOf(at)}` : 'no picture entry ahead'
}

/** Each panel with its status, worked out once per render. */
const cards = computed(() => panels.value.map((p) => ({ p, status: panelStatus(p) })))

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
      v-for="{ p, status } in cards"
      :key="p.panel.id"
      :name="p.panel.name"
      :ip="p.panel.host"
      :kind="status.kind"
      :label="status.label"
      :detail="status.detail"
      :image="image(p)"
      :image-alt="`Current image: ${p.status.showing.image.title || 'picture'}`"
      :battery="p.status.state.battery"
      :battery-text="batteryLong(p)"
      :next-at="clock(p.status.nextImageAt)"
      :next-what="nextWhat(p)"
      :href="`#/panels/${p.panel.id}`"
      :busy="uploading === p.panel.id"
      :portrait="isPortrait(p)"
      :installed="!!p.status.state.installedAt"
      @upload="pickUpload(p)"
      @install="install(p)"
    />
  </div>

  <div v-else-if="loaded" class="empty">
    <p class="empty__title">No panels yet</p>
    <Note>Add an EM32DX by its address on your network; then install the app from its page.</Note>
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
