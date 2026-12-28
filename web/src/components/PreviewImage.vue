<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { api, type PreviewTarget, previewUrl, type RenderOptions } from '../api'
import { debounced, showRaw } from '../render-options'
import { useStore } from '../store'

/*
 * A picture as the server renders it with `options` (over the panel's): a
 * stored one (`image`, a file id) by its URL, a new one (`file`) posted.
 * Changes are followed a moment after the last one, so typing in an option
 * asks for one render, not one per key. With "Show raw" as the panel gets it.
 * The browser loads the picture only once it scrolls near view (loading="lazy").
 * With `localFiles` (for long lists of thumbnails), a new file is shown as it
 * is, from the browser, unrendered: no file is posted until it is saved.
 * Without a panel (`panelId` null) a playlist's picture, on a `portrait`
 * screen or not (a panel's own is known to the server).
 */

const props = defineProps<{ panelId: string | null; image: string | null; file?: File | null; options: RenderOptions; width: number; title?: string; localFiles?: boolean; portrait?: boolean }>()

const target = computed<PreviewTarget>(() => (showRaw.value ? 'panel' : 'view'))
/** The server's pipeline revision (settings): the URL carries it so a cached preview can't outlive a render. */
const { settings } = useStore()
const version = computed(() => settings.value?.pipelineVersion)
// The file itself is not compared as text: a new file is a new picture at once.
const asked = debounced(() => JSON.stringify([props.image, props.options, props.width, target.value, !!props.portrait, version.value ?? '']))
const file = computed(() => props.file ?? null)

const src = ref<string | null>(null)
const error = ref('')
const loading = ref(false)
let objectUrl: string | null = null
let count = 0

function show(url: string | null, blob = false) {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = blob ? url : null
  src.value = url
}

watch(
  [asked, file],
  async () => {
    const [image, options, width, to, portrait] = JSON.parse(asked.value) as [string | null, RenderOptions, number, PreviewTarget, boolean]
    error.value = ''
    const ask = ++count
    if (!file.value) {
      loading.value = !!image
      return show(image ? previewUrl(props.panelId, image, options, width, to, portrait, version.value) : null)
    }
    if (props.localFiles) {
      loading.value = true
      return show(URL.createObjectURL(file.value), true)
    }
    loading.value = true
    try {
      const blob = await api.previewOf(props.panelId, file.value, options, width, to, portrait)
      if (ask === count) show(URL.createObjectURL(blob), true)
    } catch (err) {
      if (ask === count) {
        show(null)
        error.value = (err as Error).message
      }
    } finally {
      if (ask === count && file.value) loading.value = false
    }
  },
  { immediate: true },
)
onUnmounted(() => show(null))

function failed() {
  loading.value = false
  error.value = 'No preview: check the options.'
}
</script>

<template>
  <img v-if="src" :src="src" :title="title" loading="lazy" :class="{ loading }" alt="" @load="loading = false" @error="failed" />
  <span v-if="error" class="error" :title="error">{{ error }}</span>
</template>

<style scoped>
img {
  width: 100%;
  height: 100%;
  display: block;
  transition: opacity 0.15s;
}
img.loading {
  opacity: 0.6;
}
.error {
  color: #b00020;
  font-size: 0.85em;
}
</style>
