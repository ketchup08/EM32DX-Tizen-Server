<script setup lang="ts">
interface Props {
  src?: string
  alt?: string
  // Aspect ratio of the box, used when no fixed width/height is given.
  ratio?: string
  width?: string
  height?: string
  fit?: 'cover' | 'contain'
  // Background while empty or for a no-image placeholder.
  bg?: string
}

const props = withDefaults(defineProps<Props>(), {
  ratio: '16 / 9',
  fit: 'cover',
  bg: 'var(--thumb-a)',
})
</script>

<template>
  <div
    class="img-box"
    :style="{
      aspectRatio: props.width ? undefined : props.ratio,
      width: props.width,
      height: props.height,
      background: props.bg,
    }"
  >
    <img v-if="props.src" :src="props.src" loading="lazy" :alt="props.alt ?? ''" :style="{ objectFit: props.fit }" />
    <slot />
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.img-box {
  position: relative;
  overflow: hidden;
  border: $border solid var(--ink);

  img {
    width: 100%;
    height: 100%;
    display: block;
  }
}
</style>
