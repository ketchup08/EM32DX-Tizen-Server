<script setup lang="ts">
/*
 * A picture waiting for the panel: a small screen pinned to the stage's
 * bottom right corner (PanelScreen's #overlay), over the picture still on
 * it, with "Pending" over it. With `bare` (or no slot) only the word: a
 * slot whose content is switched off with v-if is still a slot, so the
 * caller says so rather than the box guessing from $slots.
 */
const props = withDefaults(defineProps<{ portrait?: boolean; label?: string; bare?: boolean }>(), { portrait: false, label: 'Pending', bare: false })
defineSlots<{ default?: unknown }>()
</script>

<template>
  <div class="pending" :class="{ 'pending--portrait': props.portrait, 'pending--bare': props.bare || !$slots.default }">
    <span class="pending__label">{{ props.label }}</span>
    <div v-if="!props.bare && $slots.default" class="pending__screen">
      <slot />
    </div>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.pending {
  position: absolute;
  right: $space-3;
  bottom: $space-3;
  z-index: 1;
  // A label wider than a small box (portrait, on a phone) sticks out to the
  // left, into the stage, not off its clipped right edge.
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  width: 26%;
  background: var(--card);
  border: $border-thin solid var(--ink);
  box-shadow: $space-1 $space-1 0 var(--ink);

  &--portrait {
    width: 12%;
  }

  &--bare {
    width: auto;
  }
}

.pending__label {
  display: block;
  box-sizing: border-box;
  min-width: 100%;
  padding: 2px $space-2;
  background: var(--ink);
  color: var(--paper);
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}

.pending__screen {
  align-self: stretch;
  aspect-ratio: 16 / 9;
  background: var(--thumb-a);
  overflow: hidden;

  .pending--portrait & {
    aspect-ratio: 9 / 16;
  }

  :slotted(img) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}
</style>
