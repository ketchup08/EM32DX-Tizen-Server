<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isPortrait, type Playlist } from '../api'
import Header from '../components/brutalist/Header.vue'
import EntryModal from '../components/brutalist/EntryModal.vue'
import PlaylistModal from '../components/brutalist/PlaylistModal.vue'
import PlaylistsCard from '../components/brutalist/PlaylistsCard.vue'
import SelectField from '../components/brutalist/form/SelectField.vue'
import { usePlaylistEditor } from '../composables/usePlaylistEditor'
import { usePlaylists, usePlaylistsForPanel } from '../composables/usePlaylists'
import { usePageTitle } from '../composables/usePageTitle'
import { useStore } from '../store'

/*
 * The playlists' own view: every global playlist, with the rotation of one
 * chosen panel (what it shows now, its cursor, its next). Editing is the same
 * global playlist the panels use: saving it starts every panel's rotation at
 * the marked picture, stepping moves only the chosen panel. A playlist opened
 * by its route (/playlists/{id}) opens the editor; closing it goes back.
 */
const store = useStore()
const route = useRoute()
const router = useRouter()
usePageTitle(() => 'Playlists')

const { playlists } = usePlaylists()
const selected = ref(store.panels.value[0]?.panel.id ?? '')
const { playlists: views } = usePlaylistsForPanel(() => selected.value)
const data = computed(() => store.panels.value.find((p) => p.panel.id === selected.value) ?? null)
const portrait = computed(() => (data.value ? isPortrait(data.value) : false))

const notice = ref('')
const error = ref('')
const busy = ref(false)
const run = async (what: () => Promise<unknown>, done?: string) => {
  busy.value = true
  try {
    await what()
    notice.value = done ?? 'Done.'
    return true
  } catch (e) {
    error.value = (e as Error).message
    return false
  } finally {
    busy.value = false
  }
}
const lists = usePlaylistEditor(() => selected.value, data, playlists, run)

const panelOptions = computed(() => store.panels.value.map((p) => ({ value: p.panel.id, label: p.panel.name })))

/** A dialog opened by the route opens its playlist; closing it (saved or cancelled) goes back to the list. */
watch(
  () => (route.name === 'playlist' ? Number(route.params.playlistId) : null),
  (id) => {
    if (id == null) return
    const list = views.value.find((v) => v.id === id) ?? playlists.value.find((p) => p.id === id)
    if (list) lists.edit(list)
  },
  { immediate: true },
)
watch(
  () => lists.open.value,
  (open) => {
    if (!open && route.name === 'playlist') void router.replace({ name: 'playlists' })
  },
)
watch(selected, () => {
  if (lists.open.value) {
    lists.open.value = null
    if (route.name === 'playlist') void router.replace({ name: 'playlists' })
  }
})

function editFromList(list: Playlist) {
  void router.push({ name: 'playlist', params: { playlistId: list.id } })
}

async function removeFromList(list: Playlist) {
  await lists.remove(list)
  if (lists.open.value?.id === list.id) {
    lists.open.value = null
    if (route.name === 'playlist') void router.replace({ name: 'playlists' })
  }
}
</script>

<template>
  <div class="playlists-page">
    <Header class="page-head" title="Playlists" subheader="Global: every panel can use every playlist, and every panel keeps its own rotation." />

    <div class="pl-bar">
      <SelectField v-model="selected" label="Panel" :options="panelOptions" placeholder="No panel yet" />
    </div>

    <p v-if="!data" class="pl-sub">No panel yet: add one to see its playlists.</p>
    <template v-else>
      <PlaylistsCard
        v-model:new-name="lists.newName.value"
        :panel-id="selected"
        :playlists="views"
        :url-pictures="data.status.urlPictures"
        :panel-options="data.panel.options"
        :portrait="portrait"
        :busy="busy"
        :shown-by="lists.shownBy"
        @edit="editFromList"
        @remove="removeFromList"
        @create="lists.create"
        @step="lists.step"
      />

      <PlaylistModal
        v-if="lists.open.value"
        v-model="lists.open.value"
        :panel-id="selected"
        :url-pictures="data.status.urlPictures"
        :panel-options="data.panel.options"
        :portrait="portrait"
        :problem="lists.problem.value"
        :error="error"
        :busy="busy"
        @save="lists.save"
        @close="lists.open.value = null"
        @add-picture="lists.addPicture"
        @add-url="lists.addUrl"
        @edit-picture="lists.editPicture"
        @move="lists.move"
        @shuffle="lists.shuffle"
        @drop="lists.drop"
        @set-active="lists.setActive"
      />

      <EntryModal
        v-if="lists.open.value && lists.picture.value"
        v-model="lists.picture.value.draft"
        for-playlist
        :is-new="lists.picture.value.index === null"
        :panel-id="selected"
        :images="[]"
        :url-pictures="data.status.urlPictures"
        :playlists="playlists"
        :panel-options="data.panel.options"
        :portrait="portrait"
        :other-now="false"
        :problem="lists.pictureProblem.value"
        error=""
        :busy="false"
        @save="lists.applyPicture"
        @close="lists.picture.value = null"
      />
    </template>

    <p v-if="notice" class="pl-sub" role="status">{{ notice }}</p>
    <p v-if="error" class="pl-sub pl-sub--bad" role="alert">{{ error }}</p>
  </div>
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.playlists-page {
  max-width: 1100px;
  margin: 0 auto;
  padding: $space-4;
}

.pl-bar {
  margin: $space-3 0 $space-2;
  max-width: 320px;
}

.pl-sub {
  margin: $space-2 0;
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.pl-sub--bad {
  color: #c62828;
}
</style>