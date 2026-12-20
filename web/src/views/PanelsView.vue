<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { api, type PanelWithStatus, type Settings, when } from '../api'
import PanelForm from '../components/PanelForm.vue'
import { usePanels } from '../panels'

// The panels come from the store at the root, kept up to date live (panels.ts).
const { panels, error: panelsError, refresh } = usePanels()
const settings = ref<Settings | null>(null)
const ownError = ref('')
const error = computed(() => ownError.value || panelsError.value)
const adding = ref(false)
const form = reactive({ name: '', host: '', pin: '' })

async function loadSettings() {
  try {
    settings.value = await api.settings()
    ownError.value = ''
  } catch (err) {
    ownError.value = (err as Error).message
  }
}

async function add() {
  try {
    const added = await api.addPanel({ ...form, pin: form.pin || null })
    Object.assign(form, { name: '', host: '', pin: '' })
    adding.value = false
    ownError.value = ''
    await refresh(added.panel.id)
  } catch (err) {
    ownError.value = (err as Error).message
  }
}

function state(p: PanelWithStatus): string {
  const activity = p.status.activity
  if (activity && activity.phase !== 'idle') return activity.label
  const s = p.status.state
  if (!s.active) return s.installedAt ? 'installed, not heard from yet' : 'app not installed'
  if (s.asleep) return `asleep until ${when(s.wakeAt)}`
  return 'awake'
}

onMounted(loadSettings)
</script>

<template>
  <h1>Panels</h1>
  <p v-if="settings && !settings.publicUrl" class="warning">
    Set <code>PUBLIC_URL</code> to the address panels reach this server at (e.g. <code>http://192.168.1.10:37291</code>) and restart
    the server: panels need it to reach this server.
  </p>
  <p v-if="error" class="error">{{ error }}</p>

  <table v-if="panels.length">
    <thead>
      <tr>
        <th>Name</th>
        <th>Address</th>
        <th>App</th>
        <th>Last seen</th>
        <th>Battery</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="p in panels" :key="p.panel.id">
        <td>
          <RouterLink :to="`/panels/${p.panel.id}`">{{ p.panel.name }}</RouterLink>
        </td>
        <td>{{ p.panel.host }}</td>
        <td :title="p.status.activity.detail">{{ state(p) }}<span v-if="p.status.state.build"> ({{ p.status.state.build }})</span></td>
        <td>{{ when(p.status.state.seenAt) }}</td>
        <td>
          <span v-if="p.status.state.battery !== null">{{ p.status.state.battery }} %</span>
          <span v-if="p.status.state.charging"> ⚡</span>
        </td>
      </tr>
    </tbody>
  </table>
  <p v-else>No panels yet.</p>

  <button v-if="!adding" @click="adding = true">Add panel</button>
  <section v-else class="card">
    <h2>Add panel</h2>
    <PanelForm v-model="form" @submit="add" submit-label="Add panel" />
    <button class="secondary" @click="adding = false">Cancel</button>
  </section>
</template>
