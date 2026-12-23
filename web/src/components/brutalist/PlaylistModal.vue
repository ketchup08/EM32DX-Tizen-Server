<script setup lang="ts">
import { computed, ref } from 'vue'
import type { RenderOptions, UrlPicture } from '../../api'
import { activeIndex, type PlaylistDraft } from '../../composables/usePlaylistEditor'
import { layered } from '../../render-options'
import PreviewImage from '../PreviewImage.vue'
import Button from './Button.vue'
import Chip from './Chip.vue'
import Modal from './Modal.vue'
import Note from './Note.vue'
import InputField from './form/InputField.vue'

/*
 * One playlist in a dialog (usePlaylistEditor): its name, and its pictures in
 * order, each moved up or down or taken out; Randomize saves the dialog and
 * asks the server for a new, random order; new pictures added from files at
 * once, or one at a time (a picture from a URL, downloaded anew each time). A
 * picture is edited in the dialog of a scheduler picture (EntryModal), over
 * this one: the picture, its URL and its rendering. One picture is marked as
 * the one the playlist shows (the one it shows now, to begin with); another
 * is picked with its Show button, and shown once saved. Saving is the page's.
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
const emit = defineEmits<{
  save: []
  close: []
  addPicture: [File]
  addUrl: []
  editPicture: [number]
  move: [number, -1 | 1]
  shuffle: []
  drop: [number]
  setActive: [number]
}>()

/** The picture the playlist shows once saved: its place in the draft. */
const active = computed(() => activeIndex(draft.value))

const fileInput = ref<HTMLInputElement | null>(null)
function pick(e: Event) {
  const input = e.target as HTMLInputElement
  for (const file of input.files ?? []) emit('addPicture', file)
  input.value = ''
}

/** A url entry's last download, if there is one. */
const downloaded = (url: string) => props.urlPictures.find((u) => u.url === url.trim())?.fileId ?? null

const hasOwn = (options: RenderOptions) => Object.keys(options).length > 0
</script>

<template>
  <Modal :title="`Edit playlist · ${draft.name || 'unnamed'}`" @close="emit('close')">
    <form id="playlist-form" class="pl-form" @submit.prevent="emit('save')">
      <InputField v-model="draft.name" label="Name" required footer="Unique on this panel." />

      <!-- Not a Field: a <label> around these buttons would press the first of them on any click in it. -->
      <div class="pl-field" role="group" aria-labelledby="pl-pictures">
        <div class="pl-entries">
          <div class="pl-entries__head">
            <span id="pl-pictures" class="pl-field__label">Pictures</span>
            <Button
              size="sm"
              title="Randomize the order (saves first)"
              aria-label="Randomize the order"
              :disabled="busy || draft.entries.length < 2 || !!problem"
              @click="emit('shuffle')"
            >Randomize</Button>
          </div>
          <div v-for="(entry, i) in draft.entries" :key="entry.key" class="pl-entry" :class="{ 'pl-entry--active': i === active }">
            <button
              type="button"
              class="pl-entry__thumb"
              :class="{ 'pl-entry__thumb--portrait': portrait }"
              title="Edit picture"
              aria-label="Edit picture"
              @click="emit('editPicture', i)"
            >
              <PreviewImage
                v-if="entry.file || entry.image || downloaded(entry.url)"
                :panel-id="panelId"
                :image="entry.file ? null : entry.type === 'url' ? downloaded(entry.url) : entry.image"
                :file="entry.file"
                :options="layered(panelOptions, entry.options)"
                :width="portrait ? 68 : 180"
                local-files
              />
            </button>
            <span class="pl-entry__fields">
              <span class="pl-entry__name">
                {{ entry.type === 'url' ? entry.url || 'No URL yet' : entry.file ? entry.file.name : 'Picture' }}
                <Chip v-if="i === active" thin>shown</Chip>
              </span>
              <span class="pl-entry__sub">
                {{ entry.type === 'url' ? 'From URL, downloaded anew each time' : entry.file ? 'Stored when the playlist is saved' : 'Picture' }}
                · {{ i + 1 }} of {{ draft.entries.length }}
                <template v-if="hasOwn(entry.options)"> · own rendering</template>
              </span>
            </span>
            <span class="pl-entry__moves">
              <Button
                size="sm"
                title="Show this picture now (once saved)"
                :aria-label="i === active ? 'Shown now' : 'Show this picture now'"
                :aria-pressed="i === active"
                @click="emit('setActive', i)"
              >Show</Button>
              <Button size="sm" icon="pencil" title="Edit picture" aria-label="Edit picture" @click="emit('editPicture', i)" />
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

      <Note>Each picture's rendering goes over the panel's and over that of the scheduler entry showing the playlist. Saving starts the rotation at the picture marked shown; the panel gets it at its next question. New pictures are stored with the playlist.</Note>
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

.pl-entries__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $space-3;
  padding: $space-2 $space-3;
}

.pl-entry {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: $space-3;
  align-items: center;
  padding: $space-2 $space-3;
  border-bottom: $border solid var(--line);

  // The picture the playlist shows: highlighted across the row, as the scheduler's next entry.
  &--active {
    background: var(--accent);
    color: var(--accent-ink);

    .pl-entry__sub {
      color: var(--accent-soft);
    }
  }
}

.pl-entry__thumb {
  display: block;
  padding: 0;
  font: inherit;
  cursor: pointer;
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

  &:focus-visible {
    outline: $border solid var(--accent);
    outline-offset: 2px;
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

.pl-entry__sub {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.pl-entry__moves {
  display: flex;
  gap: $space-1;
}

// Narrow: the five buttons leave the name no room beside them (and overflow
// the dialog): they go on a row of their own under the picture and its name.
@media (max-width: 560px) {
  .pl-entry {
    grid-template-columns: auto minmax(0, 1fr);
    row-gap: $space-2;
  }

  .pl-entry__thumb:not(.pl-entry__thumb--portrait) {
    width: 72px;
  }

  .pl-entry__moves {
    grid-column: 1 / -1;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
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
