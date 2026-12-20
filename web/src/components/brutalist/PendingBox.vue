<script setup lang="ts">
/*
 * A picture waiting for the panel: a small screen pinned to the stage's
 * bottom right corner (PanelScreen's #overlay), over the picture still on
 * it, with "Pending" over it. Without a picture (the slot left empty) only
 * the word.
 */
const props = withDefaults(defineProps<{ portrait?: boolean; label?: string }>(), { portrait: false, label: 'Pending' })
defineSlots<{ default?: unknown }>()
</script>

<template>
  <div class="pending" :class="{ 'pending--portrait': props.portrait, 'pending--bare': !$slots.default }">
    <span class="pending__label">{{ props.label }}</span>
    <div v-if="$slots.default" class="pending__screen">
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
