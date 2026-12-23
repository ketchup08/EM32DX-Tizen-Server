<script setup lang="ts">
import type { Playlist, RenderOptions, UrlPicture } from '../../api'
import { layered } from '../../render-options'
import PreviewImage from '../PreviewImage.vue'
import Button from './Button.vue'
import Card from './Card.vue'
import Chip from './Chip.vue'

/*
 * A panel's playlists as a table (the Gallery's scheduler editor): one per
 * row, its name (the first marked: entries that pick none show it), the
 * picture it shows now (marked) and the next ones in turn, how many scheduler
 * entries show it, when it last took a picture, and its back, forward, edit
 * and remove buttons; under it a new one by its name.
 */

const newName = defineModel<string>('newName', { required: true })
const props = defineProps<{
  panelId: string
  playlists: Playlist[]
  urlPictures: UrlPicture[]
  panelOptions: RenderOptions
  portrait: boolean
  busy: boolean
  /** How many scheduler entries show a playlist. */
  shownBy: (list: Playlist) => number
}>()
const emit = defineEmits<{ edit: [Playlist]; remove: [Playlist]; create: []; step: [Playlist, 1 | -1] }>()

/** How many pictures a row shows: the one shown now, then the next ones in turn. */
const STRIP = 3

/** The picture the playlist shows now, then the next ones in turn (wrapping), each with its place. */
function strip(list: Playlist): { entry: Playlist['entries'][number]; position: number; active: boolean }[] {
  const n = list.entries.length
  const from = list.active ?? 0
  return Array.from({ length: Math.min(STRIP, n) }, (_, i) => {
    const position = (from + i) % n
    return { entry: list.entries[position]!, position, active: i === 0 && list.active !== null }
  })
}

/** A playlist entry's picture: a stored one, or a url's last download; null for none yet. */
function pictureOf(entry: Playlist['entries'][number]): string | null {
  return entry.type === 'url' ? (props.urlPictures.find((u) => u.url === entry.url)?.fileId ?? null) : entry.image
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—')
</script>

<template>
  <Card flush>
    <template #header>
      <h2 class="card-title">Playlists</h2>
    </template>

    <div class="pl-fit">
      <table class="pl-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Pictures</th>
            <th>Shown by</th>
            <th>Last taken</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(list, i) in props.playlists" :key="list.id">
            <td class="pl-table__name">
              {{ list.name }}
              <Chip v-if="i === 0" thin>first</Chip>
            </td>
            <td>
              <span class="pl-strip">
                <span
                  v-for="{ entry, position, active } in strip(list)"
                  :key="entry.id"
                  class="pl-thumb"
                  :class="{ 'pl-thumb--portrait': portrait, 'pl-thumb--active': active }"
                  :title="active ? `Shown now: picture ${position + 1} of ${list.entries.length}` : `Picture ${position + 1} of ${list.entries.length}`"
                >
                  <PreviewImage
                    v-if="pictureOf(entry)"
                    :key="panelId"
                    :panel-id="panelId"
                    :image="pictureOf(entry)"
                    :options="layered(panelOptions, entry.options)"
                    :width="portrait ? 48 : 108"
                  />
                </span>
                <span class="pl-sub">
                  <template v-if="list.active !== null">{{ list.active + 1 }} of {{ list.entries.length }} shown</template>
                  <template v-else>empty</template>
                </span>
              </span>
            </td>
            <td class="pl-sub">
              {{ shownBy(list) ? count(shownBy(list), 'entry', 'entries') : 'no entry' }}
            </td>
            <td class="pl-sub">{{ when(list.lastTakenAt) }}</td>
            <td class="pl-table__acts">
              <Button size="sm" title="Previous picture" aria-label="Previous picture" :disabled="busy || list.entries.length < 2" @click="emit('step', list, -1)">◀</Button>
              <Button size="sm" title="Next picture" aria-label="Next picture" :disabled="busy || list.entries.length < 2" @click="emit('step', list, 1)">▶</Button>
              <Button size="sm" icon="pencil" title="Edit playlist" aria-label="Edit playlist" :disabled="busy" @click="emit('edit', list)" />
              <Button size="sm" icon="x" title="Remove playlist" aria-label="Remove playlist" :disabled="busy" @click="emit('remove', list)" />
            </td>
          </tr>
          <tr v-if="!props.playlists.length">
            <td colspan="5" class="pl-sub">No playlist yet: add one, then pick it in a playlist entry.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <form class="pl-add" @submit.prevent="emit('create')">
      <input v-model="newName" class="pl-name" placeholder="New playlist name" maxlength="40" aria-label="New playlist name" />
      <Button size="sm" icon="plus" type="submit" :disabled="busy || !newName.trim()">Playlist</Button>
    </form>
  </Card>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

// One playlist per row: name | first pictures | who shows it | last take | actions.
.pl-table {
  width: 100%;
  border-collapse: collapse;

  th {
    padding: $space-2 $space-4;
    font-size: $fs-micro;
    font-weight: 900;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    text-align: left;
    color: var(--muted);
    background: var(--head-bg);
    border-bottom: $border solid var(--ink);
  }

  td {
    padding: $space-2 $space-4;
    vertical-align: middle;
    border-bottom: $border solid var(--line);
  }
}

.pl-table__name {
  font-size: $fs-emphasis;
  font-weight: 900;
  text-transform: uppercase;
  white-space: nowrap;

  .chip {
    margin-left: $space-2;
  }
}

.pl-table__acts {
  width: 1%;
  white-space: nowrap;
  text-align: right;

  > * + * {
    margin-left: $space-1;
  }
}

.pl-strip {
  display: flex;
  align-items: center;
  gap: $space-1;

  .pl-sub {
    margin-left: $space-2;
  }
}

.pl-thumb {
  display: block;
  width: 54px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: $border-thin solid var(--ink);
  background: var(--thumb-b);

  &--portrait {
    width: 24px;
    aspect-ratio: 9 / 16;
  }

  // The picture the playlist shows now: framed in the scheduler's highlight.
  &--active {
    border: $border solid var(--accent);
    outline: $border-thin solid var(--ink);
  }

  :deep(img) {
    object-fit: cover;
  }
}

.pl-sub {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.pl-add {
  display: flex;
  flex-wrap: wrap;
  gap: $space-2;
  padding: $space-3 $space-4;
}

.pl-name {
  font: inherit;
  font-size: $fs-body;
  font-weight: 700;
  padding: $space-1 $space-2;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

// Sized by the card, not the window: beside the battery card it is narrow on a wide screen.
.pl-fit {
  container-type: inline-size;
}

// Narrow: the table keeps name, pictures and actions.
@container (max-width: 760px) {
  .pl-table th:nth-child(3),
  .pl-table td:nth-child(3),
  .pl-table th:nth-child(4),
  .pl-table td:nth-child(4) {
    display: none;
  }
}

// Too narrow for one line: each playlist stacks, name and actions over its pictures.
@container (max-width: 600px) {
  .pl-table,
  .pl-table tbody {
    display: block;
  }

  .pl-table thead {
    display: none;
  }

  .pl-table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: $space-3;
    padding: $space-2 $space-3;
    border-bottom: $border solid var(--line);
  }

  .pl-table td {
    display: block;
    padding: 0;
    border-bottom: 0;
  }

  .pl-table td:nth-child(2),
  .pl-table td[colspan] {
    grid-column: 1 / -1;
    grid-row: 2;
    margin-top: $space-2;
  }

  .pl-table td[colspan] {
    margin-top: 0;
  }

  .pl-table__name {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
