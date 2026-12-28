<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { api, ApiError, type PreviewTarget, previewUrl, type RenderOptions } from '../api'
import { debounced, showRaw } from '../render-options'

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
 *
 * A preview refused because the server's preview queue is full (503) is tried
 * a couple of times, honoring Retry-After, instead of showing an error or a
 * broken picture; a real failure (no such picture, bad options) gives up.
 */

const props = defineProps<{ panelId: string | null; image: string | null; file?: File | null; options: RenderOptions; width: number; title?: string; localFiles?: boolean; portrait?: boolean }>()

const target = computed<PreviewTarget>(() => (showRaw.value ? 'panel' : 'view'))
// The file itself is not compared as text: a new file is a new picture at once.
const asked = debounced(() => JSON.stringify([props.image, props.options, props.width, target.value, !!props.portrait]))
const file = computed(() => props.file ?? null)

const src = ref<string | null>(null)
const error = ref('')
const loading = ref(false)
const retries = ref(0)
let objectUrl: string | null = null
let count = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null

function show(url: string | null, blob = false) {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = blob ? url : null
  src.value = url
}

function failed() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  loading.value = false
  error.value = 'No preview: check the options.'
}

/** Retry-After from a 503, in ms; a moment by default. */
function retryAfter(err: unknown): number {
  const seconds = Number((err as { retryAfter?: string }).retryAfter)
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 10) * 1000 : 1500
}

const isBusy = (err: unknown) => err instanceof ApiError && err.status === 503

async function request() {
  const [image, options, width, to, portrait] = JSON.parse(asked.value) as [string | null, RenderOptions, number, PreviewTarget, boolean]
  error.value = ''
  const ask = ++count
  if (!file.value) {
    loading.value = !!image
    return show(image ? previewUrl(props.panelId, image, options, width, to, portrait) : null)
  }
  if (props.localFiles) {
    loading.value = true
    return show(URL.createObjectURL(file.value), true)
  }
  loading.value = true
  try {
    const blob = await api.previewOf(props.panelId, file.value, options, width, to, portrait)
    if (ask === count) {
      retries.value = 0
      show(URL.createObjectURL(blob), true)
    }
  } catch (err) {
    if (ask !== count) return
    if (isBusy(err) && retries.value < 2) {
      // The queue was full, not the picture: wait what the server asks and try again.
      retries.value += 1
      loading.value = true
      retryTimer = setTimeout(() => {
        retryTimer = null
        void request()
      }, retryAfter(err))
      return
    }
    show(null)
    error.value = (err as Error).message
  } finally {
    if (ask === count && file.value && !retryTimer) loading.value = false
  }
}

// The picture's own URL (no file to post): the browser loads it, and a failed
// load (a full queue, say) is retried with a cache-buster, not shown broken.
function onImgError() {
  if (retries.value >= 2) return failed()
  retries.value += 1
  loading.value = true
  retryTimer = setTimeout(() => {
    retryTimer = null
    const current = src.value
    if (current) show(`${current}${current.includes('?') ? '&' : '?'}_=${Date.now()}`)
  }, 1500)
}

function onLoad() {
  retries.value = 0
  loading.value = false
}

watch(
  [asked, file],
  () => {
    retries.value = 0
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    void request()
  },
  { immediate: true },
)
onUnmounted(() => show(null))
</script>

<template>
  <img v-if="src" :src="src" :title="title" loading="lazy" :class="{ loading }" alt="" @load="onLoad" @error="onImgError" />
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