<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  // 0–100, clamped.
  value: number
  height?: string
  border?: string
}

const props = withDefaults(defineProps<Props>(), {
  height: '16px',
  border: 'var(--ink)',
})

const width = computed(() => Math.min(100, Math.max(0, props.value)) + '%')
</script>

<template>
  <div class="bar" :style="{ height: props.height, borderColor: props.border }">
    <span :style="{ width }"></span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.bar {
  border: $border-thin solid var(--ink);
  background: var(--bar-track);

  > span {
    display: block;
    height: 100%;
    background: var(--bar-fill);
  }
}
</style>
