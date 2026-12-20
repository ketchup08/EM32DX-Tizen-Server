<script setup lang="ts">
interface Props {
  tone?: 'ok' | 'warn' | 'bad'
  size?: number
}

const props = withDefaults(defineProps<Props>(), { tone: 'ok', size: 10 })
</script>

<template>
  <span
    class="dot"
    :class="`dot--${props.tone}`"
    :style="{ width: `${props.size}px`, height: `${props.size}px` }"
  ></span>
</template>

<style lang="scss" scoped>
@use 'sass:map';
@use '../../styles/brutalist/_variables' as *;

.dot {
  display: inline-block;
  flex: none;
  background: map.get($status, green);
  border: $border-thin solid var(--ink);

  &--warn {
    background: map.get($status, amber);
  }

  &--bad {
    background: map.get($status, red);
  }
}
</style>
