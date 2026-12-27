<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { PanelWithStatus } from '../api'
import Button from '../components/brutalist/Button.vue'
import Card from '../components/brutalist/Card.vue'
import Header from '../components/brutalist/Header.vue'
import Note from '../components/brutalist/Note.vue'
import StatusLed from '../components/brutalist/StatusLed.vue'
import { panelStatus } from '../panel-status'
import { stashPicture } from '../pending-picture'
import { PICTURE, READY, receive } from '../send-picture'
import { useStore } from '../store'

/*
 * A picture sent from another page, e.g. by a userscript's button: the page
 * opens /#/send?panel=<id or name> (or frames it) and hands the picture over
 * with postMessage (send-picture.ts). It then opens in the panel's entry
 * dialog as a now entry, to set how it is shown before it is sent. Without a
 * panel (and more than one), this page asks which.
 */

const route = useRoute()
const router = useRouter()
const { panels, loaded } = useStore()

const wanted = computed(() => (typeof route.query.panel === 'string' ? route.query.panel : ''))

const file = ref<File | null>(null)
const error = ref('')
const preview = ref<string | null>(null)
onBeforeUnmount(() => preview.value && URL.revokeObjectURL(preview.value))

/** The picture, handed over by the opener or parent. */
async function getPicture(): Promise<File> {
  // Long enough for the sending page to download a large picture first.
  const file = await receive(60_000)
  if (!file) throw new Error('No picture came: open this page from a page that hands one over.')
  return file
}

getPicture().then(
  (f) => {
    file.value = f
    preview.value = URL.createObjectURL(f)
  },
  (err: Error) => (error.value = err.message),
)

/** The panel the link names, by id or name; null for none named or none such. */
const named = computed<PanelWithStatus | null>(() => {
  const w = wanted.value.trim().toLowerCase()
  if (!w) return null
  return panels.value.find((p) => p.panel.id.toLowerCase() === w) ?? panels.value.find((p) => p.panel.name.toLowerCase() === w) ?? null
})

/** The panel to send to without asking: the one named, or the only one. */
const target = computed(() => named.value ?? (!wanted.value && panels.value.length === 1 ? panels.value[0]! : null))

function sendTo(p: PanelWithStatus) {
  if (!file.value) return
  stashPicture(file.value)
  void router.replace({ name: 'panel-entry-new', params: { panel: p.panel.name, type: 'now' } })
}

watch([file, target], () => target.value && sendTo(target.value), { immediate: true })

const choices = computed(() => panels.value.map((p) => ({ p, status: panelStatus(p) })))

</script>

<template>
  <Header title="Send picture" subheader="from another page" />

  <div v-if="error" class="callout callout--bad" role="alert">{{ error }}</div>
  <p v-else-if="!file" class="callout" role="status">Loading the picture…</p>
  <div v-if="wanted && loaded && !named" class="callout callout--bad" role="alert">No panel "{{ wanted }}": choose one.</div>

  <div v-if="file && !target" class="send">
    <Card class="send__picture">
      <template #header><h2 class="card-title">Picture</h2></template>
      <img v-if="preview" :src="preview" loading="lazy" :alt="file.name" />
      <p class="send__name">{{ file.name }}</p>
    </Card>

    <Card flush>
      <template #header><h2 class="card-title">Send to</h2></template>
      <p v-if="!loaded" class="send__empty">Loading panels…</p>
      <p v-else-if="!choices.length" class="send__empty">No panels yet.</p>
      <button v-for="{ p, status } in choices" :key="p.panel.id" type="button" class="send__panel" @click="sendTo(p)">
        <StatusLed :kind="status.kind" />
        <span class="send__panel-name">{{ p.panel.name }}</span>
        <span class="send__panel-host">{{ p.panel.host }}</span>
      </button>
    </Card>
  </div>

  <Card v-if="error" class="send__help">
    <Note>
      The page you send from hands the picture over. Open this page from it without <code>noopener</code> (or in an iframe); it posts
      <code>{ type: '{{ READY }}' }</code> to its opener or parent and takes <code>{ type: '{{ PICTURE }}', data: Blob, name }</code> back. An example userscript is in the server's README.
    </Note>
    <span><Button @click="router.push('/')">Panels</Button></span>
  </Card>
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.callout {
  margin: $space-4 0;
  padding: $space-3 $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  font-size: $fs-body;
  font-weight: 700;
  overflow-wrap: anywhere;

  &--bad {
    border-color: #c62828;
    color: #c62828;
  }
}

.card-title {
  margin: 0;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.send {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: $space-5;
  align-items: start;
  margin-top: $space-5;
}

@media (max-width: 860px) {
  .send {
    grid-template-columns: minmax(0, 1fr);
  }
}

.send__picture img {
  display: block;
  max-width: 100%;
  max-height: 60vh;
  margin: 0 auto;
  border: $border solid var(--ink);
}

.send__name {
  margin: $space-3 0 0;
  font-size: $fs-micro;
  font-weight: 800;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.send__empty {
  margin: 0;
  padding: $space-4 $space-5;
  font-weight: 700;
  color: var(--muted);
}

.send__panel {
  display: flex;
  align-items: center;
  gap: $space-3;
  width: 100%;
  padding: $space-3 $space-4;
  font: inherit;
  text-align: left;
  background: var(--card);
  color: var(--ink);
  border: 0;
  border-bottom: $border solid var(--line);
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background: var(--accent);
    color: var(--accent-ink);
  }
}

.send__panel-name {
  flex: 1;
  font-size: $fs-emphasis;
  font-weight: 900;
}

.send__panel-host {
  font-size: $fs-micro;
  font-weight: 800;
}

.send__help {
  margin-top: $space-5;

  :deep(.card__body) {
    display: grid;
    gap: $space-3;
  }
}

</style>
