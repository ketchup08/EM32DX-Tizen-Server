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
@use '../../styles/brutalist/_variables' as *;

.dot {
  display: inline-block;
  flex: none;
  background: #22a95f;
  border: $border-thin solid var(--ink);

  &--warn {
    background: #d8a13c;
  }

  &--bad {
    background: #ef6a5e;
  }
}
</style>
