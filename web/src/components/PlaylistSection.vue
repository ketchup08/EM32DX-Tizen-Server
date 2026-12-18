<script setup lang="ts">
import { ref } from 'vue'
import { type ImageInfo, type Playlist, type PlaylistInput, type RenderOptions, type UrlPicture, when } from '../api'
import { layered } from '../render-options'
import PlaylistModal from './PlaylistModal.vue'
import PreviewImage from './PreviewImage.vue'

/*
 * A panel's playlist, above the scheduler: the next few pictures it will
 * take — a playlist entry in the scheduler shows the playlist, and when that
 * entry comes around (its time) the panel takes the next picture on the next
 * question, wake or poll — and the editing of them all in a modal, saved as
 * a whole with new pictures.
 */
const props = defineProps<{
  panelId: string
  playlist: Playlist | null
  images: ImageInfo[]
  urlPictures: UrlPicture[]
  busy: boolean
  portrait: boolean
  /** The panel's render options (as being edited), under each entry's. */
  panelOptions: RenderOptions
}>()
/** The playlist as it is saved (PlaylistInput), and the new pictures its entries show (by `upload`, their index). */
const emit = defineEmits<{ save: [PlaylistInput, File[]] }>()

const editing = ref(false)
const shotWidth = () => (props.portrait ? 64 : 140)
</script>

<template>
  <section v-if="playlist" class="card">
    <h2>Playlist</h2>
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
    <p v-else class="hint">Nothing in the playlist yet: the panel shows its scheduler only.</p>
    <p class="row">
      <button @click="editing = true">Edit playlist</button>
      <span v-if="playlist.entries.length" class="hint">
        {{ playlist.entries.length }} {{ playlist.entries.length === 1 ? 'picture' : 'pictures' }}: while a playlist entry is
        current, the panel takes the next one when that entry comes around (not on waking alone).
        <template v-if="playlist.lastTakenAt"> Last taken {{ when(playlist.lastTakenAt) }}.</template>
      </span>
    </p>
    <PlaylistModal
      v-if="editing && playlist"
      :panel-id="panelId"
      :playlist="playlist"
      :images="images"
      :url-pictures="urlPictures"
      :busy="busy"
      :portrait="portrait"
      :panel-options="panelOptions"
      @close="editing = false"
      @save="(entries, pictures) => emit('save', entries, pictures)"
    />
  </section>
</template>

<style scoped>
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