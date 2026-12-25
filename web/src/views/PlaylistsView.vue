<script setup lang="ts">
import { computed } from 'vue'
import type { Playlist } from '../api'
import EntryModal from '../components/brutalist/EntryModal.vue'
import Header from '../components/brutalist/Header.vue'
import PlaylistModal from '../components/brutalist/PlaylistModal.vue'
import PlaylistsCard from '../components/brutalist/PlaylistsCard.vue'
import { useActions } from '../composables/useActions'
import { useDialogRoutes } from '../composables/useDialogRoutes'
import { panelsShowing, usePlaylistEditor } from '../composables/usePlaylistEditor'
import { useStore } from '../store'

/*
 * The playlists, shared by all panels: a list of them, and one at a time in a
 * dialog on its own route (/playlists/{id}). Which panel shows which is set
 * in the panels' schedules. A playlist's picture dialog is the playlist's
 * own: it has no route (a new picture has no id, nor a file a URL).
 */

const { panels, playlists, loaded, error: loadError } = useStore()
const { busy, error, notice, run } = useActions()
const lists = usePlaylistEditor(panels, run)
const { open, newName, problem, picture, pictureProblem } = lists

useDialogRoutes({
  page: () => ({ name: 'playlists' }),
  ready: () => loaded.value,
  routeOfOpen: () => (open.value ? { name: 'playlist', params: { playlistId: String(open.value.id) } } : null),
  draft: () => (open.value ? [open.value, picture.value] : null),
  open: (route) => {
    if (route.name !== 'playlist') {
      picture.value = null
      open.value = null
      return true
    }
    const id = Number(route.params.playlistId)
    if (open.value?.id === id) return true
    const list = playlists.value.find((l) => l.id === id)
    if (list) lists.edit(list)
    return !!list
  },
})

/** The open playlist's pictures laid out as it is set, also before it is saved. */
const portrait = computed(() => open.value?.orientation === 'portrait')
const shownBy = (list: Playlist) => panelsShowing(list, panels.value).map((p) => p.panel.name)

/** The last download of each url, whichever panel's: to show a playlist's url pictures. */
const urlPictures = computed(() => panels.value.flatMap((p) => p.status.urlPictures).sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt)))
const downloads = computed(() => new Map(urlPictures.value.map((u) => [u.url, u.fileId])))
const latest = computed(() => [...new Map(urlPictures.value.map((u) => [u.url, u])).values()])

const subheader = computed(() => {
  if (!loaded.value) return 'Loading…'
  const n = playlists.value.length
  return n ? `${n} ${n === 1 ? 'playlist' : 'playlists'}, shared by all panels` : 'Shared by all panels'
})
</script>

<template>
  <Header class="page-head" title="Playlists" :subheader="subheader" />

  <div v-if="(error && !open) || loadError" class="callout callout--bad" role="alert">{{ (!open && error) || loadError }}</div>
  <div v-if="notice" class="callout" role="status">{{ notice }}</div>

  <PlaylistsCard
    v-if="loaded"
    v-model:new-name="newName"
    :playlists="playlists"
    :busy="busy"
    :shown-by="shownBy"
    @edit="lists.edit"
    @remove="lists.remove"
    @create="lists.create"
  />

  <PlaylistModal
    v-if="open"
    v-model="open"
    :downloads="downloads"
    :problem="problem"
    :error="error"
    :busy="busy"
    @save="lists.save"
    @close="open = null"
    @add-picture="lists.addPicture"
    @add-url="lists.addUrl"
    @edit-picture="lists.editPicture"
    @move="lists.move"
    @shuffle="lists.shuffle"
    @drop="lists.drop"
  />

  <EntryModal
    v-if="open && picture"
    v-model="picture.draft"
    for-playlist
    :is-new="picture.index === null"
    :panel-id="null"
    :images="[]"
    :url-pictures="latest"
    :playlists="[]"
    :positions="[]"
    :panel-options="{}"
    :portrait="portrait"
    :other-now="false"
    :problem="pictureProblem"
    error=""
    :busy="false"
    @save="lists.applyPicture"
    @close="picture = null"
  />
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.page-head {
  margin-bottom: $space-5;
}

.callout {
  margin: 0 0 $space-4;
  padding: $space-3 $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  font-size: $fs-body;
  font-weight: 700;

  &--bad {
    border-color: #c62828;
    color: #c62828;
  }
}
</style>
