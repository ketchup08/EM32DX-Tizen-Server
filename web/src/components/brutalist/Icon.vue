<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 16 })
</script>

<template>
  <svg class="icon" :width="size" :height="size" aria-hidden="true">
    <use :href="`#icon-${name}`" />
  </svg>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.icon {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>