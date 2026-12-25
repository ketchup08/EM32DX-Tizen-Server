<script setup lang="ts">
import type { Playlist } from '../../api'
import PreviewImage from '../PreviewImage.vue'
import Button from './Button.vue'
import Card from './Card.vue'

/*
 * The playlists as a table (the Gallery's scheduler editor): one per row, its
 * name, its first pictures, the panels whose schedule shows it, and its edit
 * and remove buttons; under it a new one by its name.
 */

const newName = defineModel<string>('newName', { required: true })
defineProps<{
  playlists: Playlist[]
  busy: boolean
  /** The names of the panels showing a playlist. */
  shownBy: (list: Playlist) => string[]
}>()
const emit = defineEmits<{ edit: [Playlist]; remove: [Playlist]; create: [] }>()

/** How many pictures a row shows: the first ones. */
const STRIP = 3

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
</script>

<template>
  <Card flush>
    <div class="pl-fit">
      <table class="pl-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Pictures</th>
            <th>Shown by</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="list in playlists" :key="list.id">
            <td class="pl-table__name">{{ list.name }}</td>
            <td>
              <span class="pl-strip">
                <span v-for="entry in list.entries.slice(0, STRIP)" :key="entry.id" class="pl-thumb" :class="{ 'pl-thumb--portrait': list.orientation === 'portrait' }">
                  <PreviewImage v-if="entry.picture" :panel-id="null" :image="entry.picture" :options="entry.options" :portrait="list.orientation === 'portrait'" :width="list.orientation === 'portrait' ? 48 : 108" />
                </span>
                <span class="pl-sub">{{ list.entries.length ? count(list.entries.length, 'picture', 'pictures') : 'empty' }} · {{ list.orientation }}</span>
              </span>
            </td>
            <td class="pl-sub">{{ shownBy(list).join(', ') || 'no panel' }}</td>
            <td class="pl-table__acts">
              <Button size="sm" icon="pencil" title="Edit playlist" aria-label="Edit playlist" :disabled="busy" @click="emit('edit', list)" />
              <Button size="sm" icon="x" title="Remove playlist" aria-label="Remove playlist" :disabled="busy" @click="emit('remove', list)" />
            </td>
          </tr>
          <tr v-if="!playlists.length">
            <td colspan="4" class="pl-sub">No playlist yet: add one, then pick it in a playlist entry of a panel's schedule.</td>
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

// One playlist per row: name | first pictures | panels showing it | actions.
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

// Sized by the card, not the window.
.pl-fit {
  container-type: inline-size;
}

// Narrow: the table keeps name, pictures and actions.
@container (max-width: 700px) {
  .pl-table th:nth-child(3),
  .pl-table td:nth-child(3) {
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
