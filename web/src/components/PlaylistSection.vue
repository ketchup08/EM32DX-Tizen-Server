<script setup lang="ts">
import { ref } from 'vue'
import { type ImageInfo, type Playlist, type PlaylistInput, type RenderOptions, type UrlPicture, when } from '../api'
import { layered } from '../render-options'
import PlaylistModal from './PlaylistModal.vue'
import PreviewImage from './PreviewImage.vue'

/*
 * A panel's playlists, above the scheduler: for each, the next few pictures
 * it will take — a playlist entry in the scheduler shows the playlist it
 * picks (the first when it picks none), and when that entry comes around
 * (its time) the panel takes that playlist's next picture on the next
 * question, wake or poll — and the editing of one in a modal, saved as a
 * whole with new pictures. New playlists are added here by name.
 */
const props = defineProps<{
  panelId: string
  playlists: Playlist[] | null
  images: ImageInfo[]
  urlPictures: UrlPicture[]
  busy: boolean
  portrait: boolean
  /** The panel's render options (as being edited), under each entry's. */
  panelOptions: RenderOptions
}>()
const emit = defineEmits<{
  /** A new, empty playlist by this name. */
  create: [string]
  /** A playlist as it is saved (PlaylistInput), and the new pictures its entries show (by `upload`, their index). */
  save: [number, PlaylistInput, File[]]
  /** A playlist removed (its id, and its name for the notice). */
  remove: [number, string]
}>()

/** The id of the playlist being edited. */
const editing = ref<number | null>(null)
const newName = ref('')
const shotWidth = () => (props.portrait ? 64 : 140)
const editedPlaylist = () => props.playlists?.find((p) => p.id === editing.value) ?? null
const taken = (name: string) => !!props.playlists?.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())

function create() {
  const name = newName.value.trim()
  if (!name || taken(name)) return
  emit('create', name)
  newName.value = ''
}

function remove(playlist: Playlist) {
  if (confirm(`Remove the playlist ${playlist.name}? The scheduler entries that show it show the first playlist instead.`)) emit('remove', playlist.id, playlist.name)
}
</script>

<template>
  <section v-if="playlists" class="card">
    <h2>Playlists</h2>
    <p v-if="!playlists.length" class="hint">No playlist yet: add one, then pick it in a playlist entry of the scheduler.</p>
    <div v-for="(playlist, n) in playlists" :key="playlist.id" class="playlist">
      <h3>
        {{ playlist.name }}
        <span v-if="n === 0 && playlists.length > 1" class="hint">(the first: shown by playlist entries that pick none)</span>
      </h3>
      <div v-if="playlist.entries.length" class="strip">
        <figure v-for="(p, i) in playlist.next" :key="i" class="shot" :class="{ portrait }">
          <PreviewImage
            v-if="p.picture"
            :panel-id="panelId"
            :image="p.picture"
            :options="layered(panelOptions, p.entry.options)"
            :width="shotWidth() * 2"
            :title="p.entry.type === 'url' ? `from ${p.entry.url}` : undefined"
          />
          <span v-else class="none">no picture yet</span>
          <figcaption>{{ i === 0 ? 'next' : `#${i + 1}` }}</figcaption>
        </figure>
      </div>
      <p v-else class="hint">Nothing in this playlist yet.</p>
      <p class="row">
        <button :disabled="busy" @click="editing = playlist.id">Edit</button>
        <button class="secondary" :disabled="busy" @click="remove(playlist)">Remove</button>
        <span v-if="playlist.entries.length" class="hint">
          {{ playlist.entries.length }} {{ playlist.entries.length === 1 ? 'picture' : 'pictures' }}: while a playlist entry showing it is
          current, the panel takes the next one when that entry comes around (not on waking alone).
          <template v-if="playlist.lastTakenAt"> Last taken {{ when(playlist.lastTakenAt) }}.</template>
        </span>
      </p>
    </div>
    <form class="row" @submit.prevent="create">
      <input v-model="newName" type="text" maxlength="40" placeholder="New playlist name" />
      <button type="submit" class="secondary" :disabled="busy || !newName.trim() || taken(newName)">+ Playlist</button>
      <span v-if="newName.trim() && taken(newName)" class="hint error">A playlist by that name exists already.</span>
    </form>
    <PlaylistModal
      v-if="editedPlaylist()"
      :panel-id="panelId"
      :playlist="editedPlaylist()!"
      :taken-names="playlists.filter((p) => p.id !== editing).map((p) => p.name)"
      :images="images"
      :url-pictures="urlPictures"
      :busy="busy"
      :portrait="portrait"
      :panel-options="panelOptions"
      @close="editing = null"
      @save="(input, pictures) => emit('save', editing!, input, pictures)"
    />
  </section>
</template>

<style scoped>
.playlist + .playlist {
  border-top: 1px solid #eee;
  padding-top: 0.5rem;
}
.playlist h3 {
  margin: 0.25rem 0 0.5rem;
}
.strip {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.5rem;
}
.shot {
  margin: 0;
}
.shot .preview,
.shot img {
  display: block;
  border: 1px solid #ddd;
  background: #f3f3f3;
}
.shot figcaption {
  font-size: 0.8em;
  color: #555;
  text-align: center;
  margin-top: 0.15rem;
}
.none {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 8rem;
  aspect-ratio: 16 / 9;
  border: 1px dashed #ccc;
  color: #888;
  font-size: 0.8em;
}
.portrait .none {
  aspect-ratio: 9 / 16;
  width: 5rem;
}
.row {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  align-items: center;
}
</style>
