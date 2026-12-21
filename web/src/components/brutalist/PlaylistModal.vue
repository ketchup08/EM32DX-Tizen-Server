<script setup lang="ts">
import { ref } from 'vue'
import type { RenderOptions, UrlPicture } from '../../api'
import type { PlaylistDraft } from '../../composables/usePlaylistEditor'
import { layered } from '../../render-options'
import PreviewImage from '../PreviewImage.vue'
import Button from './Button.vue'
import Modal from './Modal.vue'
import Note from './Note.vue'
import InputField from './form/InputField.vue'

/*
 * One playlist in a dialog (usePlaylistEditor): its name, and its pictures in
 * order, each moved up or down or taken out; a new one added as a picture or
 * as a URL downloaded anew each time. Saving is the page's.
 */

const draft = defineModel<PlaylistDraft>({ required: true })
const props = defineProps<{
  panelId: string
  urlPictures: UrlPicture[]
  panelOptions: RenderOptions
  portrait: boolean
  problem: string | null
  error: string
  busy: boolean
}>()
const emit = defineEmits<{ save: []; close: []; addPicture: [File]; addUrl: []; move: [number, -1 | 1]; drop: [number] }>()

const fileInput = ref<HTMLInputElement | null>(null)
function pick(e: Event) {
  const input = e.target as HTMLInputElement
  for (const file of input.files ?? []) emit('addPicture', file)
  input.value = ''
}

/** A url entry's last download, if there is one. */
const downloaded = (url: string) => props.urlPictures.find((u) => u.url === url.trim())?.fileId ?? null
</script>

<template>
  <Modal :title="`Edit playlist · ${draft.name || 'unnamed'}`" @close="emit('close')">
    <form id="playlist-form" class="pl-form" @submit.prevent="emit('save')">
      <InputField v-model="draft.name" label="Name" required footer="Unique on this panel." />

      <!-- Not a Field: a <label> around these buttons would press the first of them on any click in it. -->
      <div class="pl-field" role="group" aria-labelledby="pl-pictures">
        <span id="pl-pictures" class="pl-field__label">Pictures</span>
        <div class="pl-entries">
          <div v-for="(entry, i) in draft.entries" :key="entry.key" class="pl-entry">
            <span class="pl-entry__thumb" :class="{ 'pl-entry__thumb--portrait': portrait }">
              <PreviewImage
                v-if="entry.file || entry.image || downloaded(entry.url)"
                :panel-id="panelId"
                :image="entry.file ? null : entry.type === 'url' ? downloaded(entry.url) : entry.image"
                :file="entry.file"
                :options="layered(panelOptions, entry.options)"
                :width="portrait ? 68 : 180"
              />
            </span>
            <span class="pl-entry__fields">
              <input
                v-if="entry.type === 'url'"
                v-model="entry.url"
                class="pl-entry__url"
                type="url"
                required
                placeholder="https://…"
                aria-label="URL"
              />
              <span v-else class="pl-entry__name">{{ entry.file ? entry.file.name : 'Picture' }}</span>
              <span class="pl-entry__sub">
                {{ entry.type === 'url' ? 'From URL, downloaded anew each time' : entry.file ? 'Stored when the playlist is saved' : 'Picture' }}
                · {{ i + 1 }} of {{ draft.entries.length }}
              </span>
            </span>
            <span class="pl-entry__moves">
              <Button size="sm" title="Move up" aria-label="Move up" :disabled="i === 0" @click="emit('move', i, -1)">↑</Button>
              <Button size="sm" title="Move down" aria-label="Move down" :disabled="i === draft.entries.length - 1" @click="emit('move', i, 1)">↓</Button>
              <Button size="sm" icon="x" title="Remove" aria-label="Remove" @click="emit('drop', i)" />
            </span>
          </div>
          <p v-if="!draft.entries.length" class="pl-entries__empty">Nothing yet: add the first picture.</p>
          <div class="pl-entries__add">
            <Button size="sm" icon="plus" @click="fileInput?.click()">Picture</Button>
            <Button size="sm" icon="plus" @click="emit('addUrl')">Picture from URL</Button>
            <input ref="fileInput" class="sr-only" type="file" accept="image/png,image/jpeg" multiple tabindex="-1" aria-hidden="true" @change="pick" />
          </div>
        </div>
      </div>

      <Note>Saving starts the rotation over. New pictures are stored with the playlist.</Note>
      <p v-if="error" class="pl-form__error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button variant="primary" type="submit" form="playlist-form" :disabled="busy || !!problem" :title="problem ?? undefined">Save playlist</Button>
      <Button @click="emit('close')">Cancel</Button>
      <span v-if="problem" class="pl-form__problem">{{ problem }}</span>
    </template>
  </Modal>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.pl-form {
  display: grid;
  gap: $space-4;
}

.pl-field {
  display: grid;
  gap: $space-1;
}

// As Field's label.
.pl-field__label {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.pl-entries {
  border: $border solid var(--ink);
  background: var(--card);
}

.pl-entry {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: $space-3;
  align-items: center;
  padding: $space-2 $space-3;
  border-bottom: $border solid var(--line);
}

.pl-entry__thumb {
  display: block;
  width: 90px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: $border solid var(--ink);
  background: var(--thumb-b);

  &--portrait {
    width: 34px;
    aspect-ratio: 9 / 16;
  }

  :deep(img) {
    object-fit: cover;
  }
}

.pl-entry__fields {
  display: grid;
  gap: $space-1;
  min-width: 0;
}

.pl-entry__name {
  font-size: $fs-emphasis;
  font-weight: 900;
  overflow-wrap: anywhere;
}

.pl-entry__url {
  font: inherit;
  font-size: $fs-body;
  font-weight: 700;
  padding: $space-1 $space-2;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
  min-width: 0;
}

.pl-entry__sub {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.pl-entry__moves {
  display: flex;
  gap: $space-1;
}

.pl-entries__empty {
  margin: 0;
  padding: $space-3 $space-4;
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.pl-entries__add {
  display: flex;
  flex-wrap: wrap;
  gap: $space-2;
  padding: $space-2 $space-3;
}

.pl-form__error {
  margin: 0;
  padding: $space-3 $space-4;
  border: $border solid #c62828;
  color: #c62828;
  font-weight: 700;
}

.pl-form__problem {
  font-size: $fs-micro;
  font-weight: 800;
  color: var(--muted);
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
