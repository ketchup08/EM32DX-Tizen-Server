<script setup lang="ts">
interface Props {
  // Which corner of the (relative) parent the badge pins to.
  at?: 'top' | 'bottom'
  // Loud: uppercase 900. Quiet: sentence case 700 (the "since" caption).
  loud?: boolean
}

const props = withDefaults(defineProps<Props>(), { at: 'top', loud: true })
</script>

<template>
  <span class="badge" :class="[`badge--${props.at}`, { 'badge--loud': props.loud }]">
    <slot />
  </span>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.badge {
  position: absolute;
  left: $space-2;
  display: inline-flex;
  align-items: center;
  gap: $space-1;
  background: var(--ink);
  color: var(--paper);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 700;

  &--top {
    top: $space-2;
  }

  &--bottom {
    bottom: $space-2;
  }

  &--loud {
    font-weight: 900;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
}
</style>
