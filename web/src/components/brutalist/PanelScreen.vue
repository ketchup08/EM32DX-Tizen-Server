<script setup lang="ts">
/*
 * A panel on a wall: the stage is 16:9 whatever the panel, so cards line up;
 * the screen inside keeps its own shape (16:9, or 9:16 when it stands
 * upright) and shows the whole picture, uncropped. The picture comes in the
 * default slot (an <img>, or PreviewImage); badges in #overlay, pinned to the
 * stage's corners.
 */
const props = withDefaults(defineProps<{ portrait?: boolean }>(), { portrait: false })
defineSlots<{ default?: unknown; overlay?: unknown }>()
</script>

<template>
  <div class="stage">
    <div class="stage__screen" :class="{ 'stage__screen--portrait': props.portrait }">
      <slot />
    </div>
    <slot name="overlay" />
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

// The wall: a faint dot grid on the header colour.
.stage {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  // Wider at the sides: a 16:9 screen then fits inside a 16:9 wall.
  padding: $space-3 $space-5;
  box-sizing: border-box;
  overflow: hidden;
  background-color: var(--head-bg);
  background-image: radial-gradient(var(--line) 1px, transparent 1px);
  background-size: 12px 12px;
}

// The panel itself: its own shape, hung with a hard shadow.
.stage__screen {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: var(--thumb-a);
  border: $border-thin solid var(--ink);
  box-shadow: $space-1 $space-1 0 var(--ink);
  box-sizing: border-box;
  overflow: hidden;

  &--portrait {
    width: auto;
    height: 100%;
    aspect-ratio: 9 / 16;
  }

  // The preview is the screen's shape already.
  :slotted(img) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}
</style>
