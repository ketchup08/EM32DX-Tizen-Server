<script setup lang="ts">
import { reactive, watch } from 'vue'
import type { ImageInfo, Playlist, PlaylistEntryInput, PlaylistInput, RenderOptions, UrlPicture } from '../api'
import { type Picture, pictureOf } from '../picture'
import { layered, showRaw } from '../render-options'
import PictureEditor from './PictureEditor.vue'
import PreviewImage from './PreviewImage.vue'
import RenderOptionsForm from './RenderOptionsForm.vue'

/*
 * A panel's playlist in a modal, saved as a whole: every entry is a picture
 * (stored or new, PNG or JPEG) or one downloaded from a URL, each with its
 * own render options. The panel takes them one by one as the playlist entry
 * comes around (on the next wake or poll); waking alone does not advance it.
 * new pictures are stored with the playlist when it is saved, and the
 * rotation starts over. Mirrors SchedulerForm's rows, minus the times.
 */
const props = defineProps<{
  panelId: string
  playlist: Playlist
  /** The panel's other playlists' names: a name is unique per panel, ignoring case. */
  takenNames: string[]
  images: ImageInfo[]
  urlPictures: UrlPicture[]
  busy: boolean
  portrait: boolean
  /** The panel's render options (as being edited), under each entry's. */
  panelOptions: RenderOptions
}>()
/** The playlist as it is saved (PlaylistInput), and the new pictures its entries show (by `upload`, their index). */
const emit = defineEmits<{ save: [PlaylistInput, File[]]; close: [] }>()

type EntryType = PlaylistEntryInput['type']
interface Row {
  type: EntryType
  /** An image entry's picture; how a url entry's is shown. */
  picture: Picture
  /** A url entry's URL. */
  url: string
}

const toRow = (entry: Playlist['entries'][number]): Row => ({ type: entry.type, picture: pictureOf(entry), url: entry.url ?? '' })
const fromProps = () => ({ name: props.playlist.name, rows: props.playlist.entries.map(toRow) })
const form = reactive(fromProps())

// The page reloads every few seconds: only a playlist that really changed (saved) replaces what is being edited.
watch(
  () => JSON.stringify(props.playlist),
  () => Object.assign(form, fromProps()),
)

const stored = (fileId: string | null) => !!fileId && props.images.some((i) => i.fileId === fileId)
const hasPicture = (p: Picture) => !!p.file || stored(p.image)
/** A picture entry needs a picture: a stored one or a new one; a url entry its URL. */
const missing = (row: Row) => (row.type === 'image' && !hasPicture(row.picture)) || (row.type === 'url' && !row.url.trim())
/** The picture last downloaded for a url entry's URL, as it is shown. */
const downloaded = (row: Row) => props.urlPictures.find((p) => p.url === row.url.trim()) ?? null
/** The name is blank, or another playlist's. */
const badName = () => !form.name.trim() || props.takenNames.some((n) => n.toLowerCase() === form.name.trim().toLowerCase())
const thumbWidth = () => (props.portrait ? 72 : 160)
const time = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })

function move(row: Row, up: boolean) {
  const i = form.rows.indexOf(row)
  const j = i + (up ? -1 : 1)
  if (i < 0 || j < 0 || j >= form.rows.length) return
  const first = form.rows[i]!
  form.rows[i] = form.rows[j]!
  form.rows[j] = first
}

function save() {
  const files: File[] = []
  const send = (picture: Picture) => {
    const { image, file, options } = picture
    if (!file) return { image, options }
    files.push(file)
    return { upload: files.length - 1, options }
  }
  const entries = form.rows.map((r) =>
    r.type === 'url' ? { type: r.type, url: r.url.trim(), options: r.picture.options } : { type: r.type, ...send(r.picture) },
  )
  emit('save', { name: form.name.trim(), entries }, files)
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="modal">
      <h2>Playlist {{ playlist.name }}</h2>
      <label class="row">
        Name
        <input v-model="form.name" type="text" maxlength="40" required />
        <span v-if="form.name.trim() && badName()" class="hint error">A playlist by that name exists already.</span>
      </label>
      <p class="hint">
        The pictures the panel rotates through: when a playlist entry in the scheduler that picks this playlist comes around it takes the next one, and shows it until a scheduler
        picture entry comes. Each picture fills the screen or sits in a passe-partout, as its thumbnail shows. New pictures
        are stored with the playlist when it is saved; the rotation starts over.
      </p>
      <label class="raw" title="The thumbnails graded for the panel's inks, with the room's lift: as the panel gets them, for checking">
        <input v-model="showRaw" type="checkbox" /> Show raw
      </label>
      <table class="entries">
        <tr v-for="(row, i) in form.rows" :key="i">
          <td>
            <select v-model="row.type">
              <option value="image">Picture</option>
              <option value="url">Picture from URL</option>
            </select>
          </td>
          <td>
            <PictureEditor
              v-if="row.type === 'image'"
              v-model="row.picture"
              :panel-id="panelId"
              :images="images"
              :portrait="portrait"
              :panel-options="panelOptions"
            />
            <div v-else class="url">
              <span v-if="downloaded(row)" class="thumb" :style="{ width: `${thumbWidth()}px` }" :class="{ portrait }">
                <PreviewImage
                  :panel-id="panelId"
                  :image="downloaded(row)!.fileId"
                  :options="layered(panelOptions, row.picture.options)"
                  :width="thumbWidth() * 2"
                  :title="`Last downloaded ${time(downloaded(row)!.fetchedAt)}`"
                />
              </span>
              <input v-model="row.url" type="url" required placeholder="https://… (downloaded anew each time)" />
              <RenderOptionsForm v-model="row.picture.options" level="entry" :below="[panelOptions]" />
            </div>
          </td>
          <td class="moves">
            <button type="button" class="secondary" title="Move up" :disabled="i === 0" @click="move(row, true)">↑</button>
            <button type="button" class="secondary" title="Move down" :disabled="i === form.rows.length - 1" @click="move(row, false)">↓</button>
            <button type="button" class="secondary" title="Remove" @click="form.rows.splice(i, 1)">×</button>
          </td>
        </tr>
      </table>
      <p v-if="!form.rows.length" class="hint">Nothing yet: add the first picture the panel should show next.</p>
      <p v-if="form.rows.some(missing)" class="hint error"> Every picture entry needs a picture, every picture from URL entry its URL.</p>
      <p class="row">
        <button type="button" class="secondary" @click="form.rows.push({ type: 'image', picture: pictureOf(null), url: '' })">+ Picture</button>
        <button type="button" class="secondary" @click="form.rows.push({ type: 'url', picture: pictureOf(null), url: '' })">
          + Picture from URL
        </button>
      </p>
      <p class="row">
        <button type="button" :disabled="busy || badName() || form.rows.some(missing)" @click="save">Save playlist</button>
        <button type="button" class="secondary" @click="emit('close')">Cancel</button>
      </p>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 2rem 1rem;
  overflow: auto;
  z-index: 10;
}
.modal {
  background: #fff;
  border: 1px solid #ccc;
  border-radius: 4px;
  padding: 1rem 1.25rem;
  max-width: 56rem;
  width: 100%;
}
.modal h2 {
  margin-top: 0;
}
label.raw {
  font-size: 0.9em;
}
.entries td {
  padding: 0.2rem 0.5rem 0.2rem 0;
  vertical-align: middle;
}
.moves {
  white-space: nowrap;
}
.url {
  display: flex;
  gap: 0.3rem;
  align-items: center;
  flex-wrap: wrap;
}
.url input[type='url'] {
  width: 18rem;
}
.thumb {
  display: inline-block;
  aspect-ratio: 16 / 9;
  background: #f3f3f3;
  border: 1px solid #ddd;
}
.thumb.portrait {
  aspect-ratio: 9 / 16;
}
.row {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  align-items: center;
}
</style>