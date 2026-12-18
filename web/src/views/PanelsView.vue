<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import { api, type PanelWithStatus, type Settings, when } from '../api'
import PanelForm from '../components/PanelForm.vue'
import { onLiveUpdate } from '../live'

const panels = ref<PanelWithStatus[]>([])
const settings = ref<Settings | null>(null)
const error = ref('')
const adding = ref(false)
const form = reactive({ name: '', host: '', pin: '' })

async function load() {
  try {
    ;[panels.value, settings.value] = await Promise.all([api.panels(), api.settings()])
    error.value = ''
  } catch (err) {
    error.value = (err as Error).message
  }
}

async function add() {
  try {
    await api.addPanel({ ...form, pin: form.pin || null })
    Object.assign(form, { name: '', host: '', pin: '' })
    adding.value = false
    await load()
  } catch (err) {
    error.value = (err as Error).message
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

// Events from any panel touch this list (several can come at once: one reload, once they settle).
let reloadTimer: ReturnType<typeof setTimeout> | undefined
const stopLive = onLiveUpdate((u) => {
  // A live activity update patches this row; anything else reloads the list.
  if (u !== 'hello' && u.type === 'activityChanged') {
    const panel = panels.value.find((p) => p.panel.id === u.panelId)
    if (panel) panel.status.activity = u.activity
    return
  }
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(load, 300)
})

onMounted(load)
onUnmounted(() => {
  stopLive()
  clearTimeout(reloadTimer)
})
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
