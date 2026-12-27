<script setup lang="ts">
import { computed } from 'vue'
import type { ComingPicture } from '../../panel-playlists'
import PreviewImage from '../PreviewImage.vue'

/*
 * The pictures of a playlist to come on one panel, in order, each with when:
 * the next one stands out. Each can be skipped once (it stays in its place,
 * those after it come earlier), and that undone; one clicked is edited.
 * Scrolls sideways.
 */

const props = defineProps<{ panelId: string; coming: ComingPicture[]; more: number; portrait: boolean; disabled: boolean }>()
const emit = defineEmits<{ edit: [entryId: number]; skip: [entryId: number, on: boolean] }>()

/** The next one to come. */
const next = computed(() => props.coming.findIndex((c) => !c.skipped))
/** One has to be left to show. */
const canSkip = computed(() => props.more > 0 || props.coming.filter((c) => !c.skipped).length > 1)
</script>

<template>
  <div class="strip">
    <div
      v-for="(item, i) in props.coming"
      :key="item.entryId"
      class="strip__item"
      :class="{ 'strip__item--first': i === next, 'strip__item--skipped': item.skipped, 'strip__item--portrait': props.portrait }"
    >
      <div class="strip__frame">
        <button type="button" class="strip__thumb" title="Edit picture" :aria-label="`Edit picture: ${item.when}`" @click="emit('edit', item.entryId)">
          <PreviewImage v-if="item.picture" :panel-id="props.panelId" :image="item.picture.fileId" :options="item.picture.options" :width="props.portrait ? 120 : 280" />
          <span v-else class="strip__none">not downloaded yet</span>
        </button>
        <button
          v-if="item.skipped || canSkip"
          type="button"
          class="strip__skip"
          :title="item.skipped ? 'Show it after all' : 'Leave it out this time, on this panel only'"
          :aria-label="item.skipped ? 'Undo the skip' : `Skip: ${item.when}`"
          :disabled="props.disabled"
          @click="emit('skip', item.entryId, !item.skipped)"
        >
          {{ item.skipped ? 'Undo' : 'Skip' }}
        </button>
      </div>
      <span class="strip__when">{{ item.when }}</span>
    </div>
    <span v-if="props.more > 0" class="strip__more">+ {{ props.more }} more</span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.strip {
  display: flex;
  align-items: flex-start;
  gap: $space-3;
  overflow-x: auto;
  // Room for the outline and the scrollbar.
  padding: 4px 4px $space-2;
}

.strip__item {
  flex: 0 0 132px;
  display: grid;
  gap: $space-1;

  &--portrait {
    flex-basis: 76px;
  }
}

.strip__thumb {
  display: grid;
  width: 100%;
  padding: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  box-sizing: border-box;
  border: $border-thin solid var(--ink);
  background: var(--thumb-b);

  .strip__item--portrait & {
    aspect-ratio: 9 / 16;
  }

  .strip__item--first &,
  &:hover,
  &:focus-visible {
    outline: $border solid var(--ink);
  }
}

// Its picture and label faded, its Undo not.
.strip__item--skipped {
  .strip__thumb {
    opacity: 0.35;
  }

  .strip__when {
    color: var(--muted);
  }
}

.strip__frame {
  position: relative;
}

// In the picture's corner while pointed at (always where nothing can hover); a skipped one's Undo in its middle, always.
.strip__skip {
  position: absolute;
  top: $space-1;
  right: $space-1;
  padding: 2px $space-2;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
  font: inherit;
  font-size: $fs-micro;
  font-weight: 900;
  cursor: pointer;

  @media (hover: hover) {
    .strip__item:not(.strip__item--skipped):not(:hover):not(:focus-within) & {
      opacity: 0;
    }
  }

  .strip__item--skipped & {
    top: 50%;
    right: 50%;
    transform: translate(50%, -50%);
  }

  &:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-ink);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}

.strip__none {
  place-self: center;
  padding: $space-1;
  font-size: $fs-micro;
  font-weight: 700;
  text-align: center;
}

.strip__when {
  font-size: $fs-micro;
  font-weight: 700;
  font-variant-numeric: tabular-nums;

  .strip__item--first & {
    font-weight: 900;
  }
}

.strip__more {
  align-self: center;
  flex: none;
  font-size: $fs-micro;
  font-weight: 900;
}
</style>
