<script setup lang="ts">
import { computed } from 'vue'
import type { AppState, PanelActivity } from '../api'
import { when } from '../api'

/**
 * The panel's current activity (server `activity`): a wake, the app
 * connecting, a picture downloading with its progress, the picture on the
 * screen, an install/reboot, or asleep. Falls back to the persisted state
 * when the server has no in-memory activity (a restart, or idle).
 */
const props = defineProps<{ activity: PanelActivity | null; state: AppState }>()

const ORDER = ['wake', 'app', 'download', 'render', 'display'] as const
type Step = (typeof ORDER)[number]
const LABELS: Record<Step, string> = {
  wake: 'Wake',
  app: 'App connected',
  download: 'Download',
  render: 'Rendering on the e-paper',
  display: 'Picture on screen',
}
/** The step the current phase is on, if the four-step cycle applies. */
const CURRENT: Record<string, Step | null> = {
  waking: 'wake',
  app: 'app',
  downloading: 'download',
  rendering: 'render',
  displayed: 'display',
  sleeping: null,
  installing: null,
  rebooting: null,
  idle: null,
}

const current = computed<PanelActivity>(() => {
  const a = props.activity
  if (a && a.phase !== 'idle') return a
  const s = props.state
  if (s.asleep) {
    return {
      phase: 'sleeping',
      since: s.sleptAt ?? s.wakeAt,
      label: 'Asleep',
      detail: s.wakeAt ? 'It wakes at its next alarm.' : 'It is asleep.',
      steps: [],
      wakeAt: s.wakeAt,
    }
  }
  if (s.active) {
    return {
      phase: 'app',
      since: s.seenAt,
      label: 'The app is running',
      detail: 'It last asked the server recently.',
      steps: s.seenAt ? [{ key: 'app', at: s.seenAt, label: 'App connected' }] : [],
      wakeAt: null,
    }
  }
  return {
    phase: 'idle',
    since: null,
    label: 'Not heard from yet',
    detail: 'The app has not asked the server since it was last seen.',
    steps: [],
    wakeAt: null,
  }
})

interface Entry {
  key: Step
  label: string
  at: string | null
  state: 'done' | 'current' | 'pending'
}

/** The cycle: the steps that happened, the current one, and what is still to come. */
const entries = computed<Entry[]>(() => {
  const phase = current.value.phase
  const currentKey = CURRENT[phase] ?? null
  if ((currentKey === null && current.value.steps.length === 0) || phase === 'installing' || phase === 'rebooting') return []
  const byKey = new Map(current.value.steps.map((s) => [s.key, s] as const))
  const out: Entry[] = []
  for (const key of ORDER) {
    const step = byKey.get(key)
    if (!step && key !== currentKey) continue
    out.push({ key, label: step?.label ?? LABELS[key], at: step?.at ?? null, state: key === currentKey ? 'current' : 'done' })
  }
  const lastKey = out.at(-1)?.key
  const start = lastKey ? ORDER.indexOf(lastKey) + 1 : 0
  for (let i = start; i < ORDER.length; i++) {
    const key = ORDER[i]!
    out.push({ key, label: LABELS[key], at: null, state: 'pending' })
  }
  return out
})

const image = computed(() => current.value.image ?? null)
const percent = computed(() => {
  const i = image.value
  if (!i || !i.total || i.total <= 0) return null
  return Math.min(100, Math.round((i.loaded / i.total) * 100))
})
const progressText = computed(() => {
  const i = image.value
  if (!i) return ''
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`
  if (!i.total || i.total <= 0) return i.loaded > 0 ? `${mb(i.loaded)} received` : 'Starting the download…'
  return `${percent.value}% · ${mb(i.loaded)} of ${mb(i.total)}`
})
const since = computed(() => (current.value.since ? new Date(current.value.since).toLocaleTimeString() : null))
const time = (iso: string) => new Date(iso).toLocaleTimeString()
</script>

<template>
  <section class="card">
    <h2>What the panel is doing</h2>
    <p class="now">
      <span class="dot" :class="current.phase" aria-hidden="true"></span>
      <strong>{{ current.label }}</strong>
      <span v-if="since" class="hint">since {{ since }}</span>
    </p>
    <p class="hint">{{ current.detail }}</p>

    <div v-if="current.phase === 'downloading'" class="download">
      <div class="bar" role="progressbar" :aria-valuenow="percent ?? undefined" aria-valuemin="0" aria-valuemax="100">
        <span :class="{ indeterminate: percent === null }" :style="percent !== null ? { width: `${percent}%` } : {}" />
      </div>
      <p class="hint">{{ progressText }}</p>
    </div>

    <template v-if="entries.length">
      <ol class="steps">
        <li v-for="e in entries" :key="e.key" :class="e.state">
          <span class="mark" aria-hidden="true">{{ e.state === 'done' ? '✓' : e.state === 'current' ? '●' : '' }}</span>
          <span>{{ e.label }}<span v-if="e.at" class="hint"> · {{ time(e.at) }}</span></span>
        </li>
      </ol>
      <p v-if="current.phase === 'sleeping'" class="hint">Last cycle.</p>
    </template>
    <p v-else-if="current.phase === 'sleeping' && current.wakeAt" class="hint">It wakes at {{ when(current.wakeAt) }}.</p>
    <p v-else-if="current.phase === 'installing' || current.phase === 'rebooting'" class="hint">
      <span class="spinner" aria-hidden="true"></span> Working on it…
    </p>
  </section>
</template>

<style scoped>
.now {
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin: 0 0 0.25rem;
}
.dot {
  display: inline-block;
  width: 0.6rem;
  height: 0.6rem;
  margin-right: 0.35rem;
  border-radius: 50%;
  background: #888;
}
.dot.waking,
.dot.installing,
.dot.rebooting {
  background: #d90;
  animation: pulse 1s infinite alternate;
}
.download {
  margin: 0.5rem 0 0.25rem;
}
.bar {
  height: 0.6rem;
  border: 1px solid #bbb;
  border-radius: 999px;
  background: #f2f2f2;
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  background: #2a7;
  transition: width 0.4s ease;
}
.bar span.indeterminate {
  width: 40%;
  animation: slide 1.2s infinite alternate;
}
.steps {
  list-style: none;
  margin: 0.75rem 0 0;
  padding: 0;
}
.steps li {
  display: flex;
  gap: 0.5rem;
  align-items: baseline;
  padding: 0.1rem 0;
}
.steps .mark {
  width: 1rem;
  text-align: center;
}
.steps li.done .mark {
  color: #070;
}
.steps li.current {
  font-weight: 600;
}
.steps li.pending {
  color: #666;
}
.spinner {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  margin-right: 0.35rem;
  border: 2px solid #bbb;
  border-top-color: #444;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes pulse {
  from {
    opacity: 0.4;
  }
  to {
    opacity: 1;
  }
}
@keyframes slide {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(250%);
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>