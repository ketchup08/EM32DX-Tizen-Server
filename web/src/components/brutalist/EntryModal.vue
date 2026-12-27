<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { originalUrl, type ImageInfo, type Playlist, type PlaylistPosition, type RenderOptions, type UrlPicture } from '../../api'
import type { Area } from '../../crop'
import { effectiveValue, layered, valueAt, withValue } from '../../render-options'
import { useStore } from '../../store'
import { DAYS, simpleCron, TYPE_LABELS, type Draft, type EntryType } from '../../scheduler-entries'
import PreviewImage from '../PreviewImage.vue'
import Button from './Button.vue'
import CropEditor from './CropEditor.vue'
import Modal from './Modal.vue'
import Note from './Note.vue'
import Field from './form/Field.vue'
import InputField from './form/InputField.vue'
import RenderOptionsFieldset from './form/RenderOptionsFieldset.vue'
import SelectField from './form/SelectField.vue'

/*
 * One scheduler entry in a dialog (scheduler-entries.ts): its type, its
 * picture (a stored one kept, or a new one sent with it), URL or playlist,
 * when it comes (a time on some days, or cron), and how its picture is shown
 * over the panel's options; beside it the picture as shown, as it is typed. The draft is edited in place; saving is the
 * page's (useScheduleEditor).
 *
 * With `forPlaylist`, one picture of a playlist instead (usePlaylistEditor),
 * over the playlist's dialog: a picture or a URL, and its rendering, no time;
 * applying it changes the playlist's draft, saved with the playlist.
 */

const draft = defineModel<Draft>({ required: true })
const props = defineProps<{
  isNew: boolean
  /** The frame's user-given name (null for a playlist's picture: of no frame in particular). */
  panel: string | null
  images: ImageInfo[]
  urlPictures: Pick<UrlPicture, 'url' | 'fileId' | 'fetchedAt'>[]
  playlists: Playlist[]
  /** Where the panel is in the playlists: the picture each brings next. */
  positions: PlaylistPosition[]
  panelOptions: RenderOptions
  portrait: boolean
  /** Another entry is the now entry: a second one cannot be. */
  otherNow: boolean
  problem: string | null
  error: string
  busy: boolean
  /** A picture of a playlist, not a scheduler entry. */
  forPlaylist?: boolean
  /** The picture of a playlist is saved right away, not applied to the playlist's draft. */
  savesNow?: boolean
  /** An uploaded picture to be shown now, replacing the now entry there is. */
  replacesNow?: boolean
}>()
const emit = defineEmits<{ save: []; close: [] }>()

const types = computed(() =>
  (props.forPlaylist ? (['image', 'url'] as EntryType[]) : (Object.keys(TYPE_LABELS) as EntryType[])).map((t) => ({ value: t, label: TYPE_LABELS[t], disabled: t === 'now' && props.otherNow })),
)
const type = computed({ get: () => draft.value.type, set: (t: string) => (draft.value.type = t as EntryType) })
const showsPicture = computed(() => draft.value.type === 'image' || draft.value.type === 'now')

/** The stored picture: one of the scheduler's, or a playlist's own (not among those). */
const stored = computed(() => {
  const image = draft.value.picture.image
  if (!image) return null
  return props.images.find((i) => i.fileId === image) ?? (props.forPlaylist ? { fileId: image, title: '' } : null)
})
const downloaded = computed(() => props.urlPictures.find((p) => p.url === draft.value.url.trim()) ?? null)
const options = computed(() => layered(props.panelOptions, draft.value.picture.options))

/** What the rendering set here stands over, and what stands over it. */
const overridesNote = computed(() => {
  if (props.forPlaylist) return 'Only for this picture. Everything else is inherited from the schedule entry, then from the panel.'
  if (draft.value.type === 'playlist') return 'For all pictures of the playlist, except where a picture has its own setting. Everything else is inherited from the panel.'
  return 'Only for this entry. Everything else is inherited from the panel.'
})

/**
 * The picture as the entry shows it, with its options as they are typed: a
 * new or stored picture, a url's last download, a playlist's next picture
 * (with its own options over the entry's); null when there is none (a wake
 * shows nothing).
 */
const preview = computed<{ image: string | null; file: File | null; options: RenderOptions; caption?: string } | null>(() => {
  const d = draft.value
  if (d.type === 'image' || d.type === 'now') {
    if (d.picture.file) return { image: null, file: d.picture.file, options: options.value }
    if (stored.value) return { image: stored.value.fileId, file: null, options: options.value }
    return null
  }
  if (d.type === 'url' && downloaded.value)
    return { image: downloaded.value.fileId, file: null, options: options.value, caption: `Last downloaded ${new Date(downloaded.value.fetchedAt).toLocaleString()}` }
  if (d.type === 'playlist') {
    const list = props.playlists.find((l) => l.id === d.playlist)
    const next = props.positions.find((l) => l.id === d.playlist)?.next
    if (list && next) return { image: next.picture, file: null, options: layered(options.value, next.options), caption: `${list.name}: its next picture, its own rendering over this` }
  }
  return null
})

/*
 * Fill's crop by hand: the frame over the picture as uploaded (a new one from
 * the browser), while the layout is fill and its crop is by hand. A new
 * picture starts in the middle again.
 */
const renderOptions = useStore().renderOptions
const chosen = (key: string) => {
  const info = renderOptions.value.find((o) => o.key === key)
  return info ? effectiveValue(info, [options.value]) : valueAt(options.value, key)
}
const byHand = computed(() => showsPicture.value && chosen('layout.type') === 'fill' && chosen('layout.fill.strategy') === 'manual')
const fileUrl = ref<string | null>(null)
watch(
  () => draft.value.picture.file,
  (file) => {
    if (fileUrl.value) URL.revokeObjectURL(fileUrl.value)
    fileUrl.value = file ? URL.createObjectURL(file) : null
  },
  { immediate: true },
)
onUnmounted(() => fileUrl.value && URL.revokeObjectURL(fileUrl.value))
const cropSrc = computed(() => fileUrl.value ?? (stored.value ? originalUrl(props.panel, stored.value.fileId) : null))
const screen = computed(() => (props.portrait ? { width: 1440, height: 2560 } : { width: 2560, height: 1440 }))
const area = computed({
  get: () => (valueAt(draft.value.picture.options, 'layout.fill.area') as Area | null | undefined) ?? null,
  set: (a: Area | null) => (draft.value.picture.options = withValue(draft.value.picture.options, 'layout.fill.area', a ?? undefined)),
})
watch(
  () => [draft.value.picture.file, draft.value.picture.image],
  () => (area.value = null),
)

/** The shortcut: fill, the crop by hand, and the frame brought into view. */
const cropBox = ref<HTMLElement | null>(null)
async function cropByHand() {
  let o = withValue(draft.value.picture.options, 'layout.type', 'fill')
  o = withValue(o, 'layout.fill.strategy', 'manual')
  draft.value.picture.options = o
  await nextTick()
  cropBox.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

const playlistChoices = computed(() => props.playlists.map((p) => ({ value: String(p.id), label: p.name })))
const playlist = computed({
  get: () => (draft.value.playlist === null ? '' : String(draft.value.playlist)),
  set: (v: string) => (draft.value.playlist = v === '' ? null : Number(v)),
})

const fileInput = ref<HTMLInputElement | null>(null)
function pick(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) Object.assign(draft.value.picture, { file, image: null })
}

function toggle(day: number) {
  const days = draft.value.days
  draft.value.days = days.includes(day) ? days.filter((d) => d !== day) : [...days, day]
}

/** Cron text instead of a time and days, or back (a cron that is not a time on some days starts over at 07:00 every day). */
function asCron(on: boolean) {
  const d = draft.value
  if (on) {
    const [h, m] = d.time.split(':').map(Number)
    d.cron = `${m} ${h} * * ${d.days.length === 7 ? '*' : [...d.days].sort().join(',')}`
    d.simple = false
  } else {
    Object.assign(d, { simple: true, ...(simpleCron(d.cron) ?? { time: '07:00', days: DAYS.map((x) => x.n) }) })
  }
}
</script>

<template>
  <Modal :title="forPlaylist ? (isNew ? 'New picture' : 'Edit picture') : isNew ? 'New entry' : 'Edit entry'" bare-aside @close="emit('close')">
    <form id="entry-form" class="entry-form" @submit.prevent="emit('save')">
      <SelectField v-model="type" label="Type" :options="types" :footer="otherNow ? 'There is a now entry already: only one can be.' : undefined" />

      <Field v-if="showsPicture" label="Picture">
        <span class="entry-form__picture">
          <span class="entry-form__name">
            {{ draft.picture.file ? draft.picture.file.name : stored ? stored.title || 'Picture' : 'No picture yet' }}
            <small v-if="draft.picture.file">stored when the {{ savesNow ? 'picture' : forPlaylist ? 'playlist' : 'entry' }} is saved</small>
          </span>
          <Button v-if="draft.picture.file || stored" size="sm" icon="crop" title="Fill the screen, with the crop chosen by hand" @click="cropByHand">Crop</Button>
          <Button size="sm" icon="upload" @click="fileInput?.click()">{{ draft.picture.file || stored ? 'Another' : 'Choose' }}</Button>
          <input ref="fileInput" class="sr-only" type="file" accept="image/png,image/jpeg" tabindex="-1" aria-hidden="true" @change="pick" />
        </span>
      </Field>

      <template v-if="draft.type === 'url'">
        <InputField v-model="draft.url" label="URL" placeholder="https://…" :footer="`The picture is downloaded anew each time the ${forPlaylist ? 'playlist comes to it' : 'entry comes'}.`" />
      </template>

      <SelectField
        v-if="draft.type === 'playlist'"
        v-model="playlist"
        label="Playlist"
        :options="playlistChoices"
        :placeholder="playlists.length ? 'Pick a playlist' : 'No playlist yet'"
        footer="Each time the entry comes, the playlist's next picture."
      />

      <Note v-if="draft.type === 'playlist' && !playlists.length">Add a playlist on the <RouterLink to="/playlists">Playlists</RouterLink> page first.</Note>

      <Field v-if="!forPlaylist && draft.type !== 'now'" label="When">
        <span v-if="draft.simple" class="entry-form__when">
          <input v-model="draft.time" class="entry-form__time" type="time" required />
          <span class="entry-form__days" role="group" aria-label="Days">
            <button
              v-for="d in DAYS"
              :key="d.n"
              type="button"
              class="day"
              :class="{ 'day--on': draft.days.includes(d.n) }"
              :aria-pressed="draft.days.includes(d.n)"
              @click="toggle(d.n)"
            >
              {{ d.label }}
            </button>
          </span>
          <a class="entry-form__switch" href="#" @click.prevent="asCron(true)">cron</a>
        </span>
        <span v-else class="entry-form__when">
          <input v-model="draft.cron" class="entry-form__cron" required placeholder="minute hour day month weekday" />
          <a class="entry-form__switch" href="#" @click.prevent="asCron(false)">time and days</a>
        </span>
      </Field>
      <Note v-else-if="draft.type === 'now'">
        Shown from the panel's next wake until the next picture entry.<template v-if="replacesNow"> Replaces the current now picture.</template>
      </Note>

      <RenderOptionsFieldset
        v-if="draft.type !== 'wake'"
        v-model="draft.picture.options"
        level="entry"
        legend="Rendering overrides"
        :note="overridesNote"
        :below="[panelOptions]"
        :below-unknown="panelId === null"
      />
      <div v-if="byHand && cropSrc" ref="cropBox">
        <CropEditor v-model="area" :src="cropSrc" :screen="screen" />
      </div>

      <slot />
      <p v-if="error" class="entry-form__error" role="alert">{{ error }}</p>
    </form>
    <template v-if="preview" #aside>
      <span class="entry-preview" :class="{ 'entry-preview--portrait': portrait }">
        <PreviewImage :panel="panel" :image="preview.image" :file="preview.file" :options="preview.options" :portrait="portrait" :width="portrait ? 576 : 1024" />
      </span>
      <p v-if="preview.caption" class="entry-preview__caption">{{ preview.caption }}</p>
    </template>
    <template #footer>
      <Button variant="primary" type="submit" form="entry-form" :disabled="busy || !!problem" :title="problem ?? undefined">
        {{ forPlaylist ? (isNew ? 'Add picture' : savesNow ? 'Save picture' : 'Apply') : isNew ? (draft.type === 'now' ? 'Send' : 'Add entry') : 'Save entry' }}
      </Button>
      <Button @click="emit('close')">Cancel</Button>
      <span v-if="problem" class="entry-form__problem">{{ problem }}</span>
    </template>
  </Modal>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.entry-form {
  display: grid;
  gap: $space-4;
}

.entry-form__picture {
  display: flex;
  align-items: center;
  gap: $space-3;
  min-width: 0;
}


.entry-form__name {
  flex: 1;
  min-width: 0;
  font-size: $fs-emphasis;
  font-weight: 900;
  overflow-wrap: anywhere;

  small {
    display: block;
    font-size: $fs-micro;
    font-weight: 700;
    color: var(--muted);
  }
}

.entry-form__when {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $space-2;
}

.entry-form__cron {
  flex: 1;
  min-width: 12rem;
}

// The week as one strip of joined chips: on ones filled with the accent.
.entry-form__days {
  display: flex;
}

.day {
  font: inherit;
  padding: $space-1 $space-2;
  border: $border solid var(--ink);
  background: var(--card);
  color: var(--ink);
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;

  & + & {
    margin-left: -$border;
  }

  &--on {
    background: var(--accent);
    color: var(--accent-ink);
  }

  &:focus-visible {
    position: relative;
    outline: $border solid var(--accent);
    outline-offset: 2px;
  }
}

.entry-form__switch {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

// The picture alone, in the panel's shape, hung beside the dialog on the scrim.
.entry-preview {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  background: var(--thumb-a);

  &--portrait {
    width: auto;
    height: min(70vh, 520px);
    aspect-ratio: 9 / 16;
    align-self: center;
  }

  :deep(img) {
    object-fit: cover;
  }
}

// On the dark scrim: light text.
.entry-preview__caption {
  margin: 0;
  font-size: $fs-micro;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.8);
  overflow-wrap: anywhere;
}

.entry-form__error {
  margin: 0;
  padding: $space-3 $space-4;
  border: $border solid #c62828;
  color: #c62828;
  font-weight: 700;
}

.entry-form__problem {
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
