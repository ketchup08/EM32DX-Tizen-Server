<script setup lang="ts">
interface Props {
  // Fill, text and border colours; defaults give the plain bordered chip.
  bg?: string
  ink?: string
  border?: string
  // 2px border instead of the full 3px (table tags and small labels).
  thin?: boolean
  dashed?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  bg: 'var(--card)',
  ink: 'var(--ink)',
  border: 'var(--ink)',
})
</script>

<template>
  <span
    class="chip"
    :class="{ 'chip--thin': props.thin, 'chip--dashed': props.dashed }"
    :style="{ background: props.bg, color: props.ink, borderColor: props.border }"
  >
    <slot />
  </span>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.chip {
  display: inline-flex;
  align-items: center;
  gap: $space-1;
  border: $border solid var(--ink);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;

  &--thin {
    border-width: $border-thin;
  }

  &--dashed {
    border-style: dashed;
  }
}
</style>
