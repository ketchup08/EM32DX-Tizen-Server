<script setup lang="ts">
const props = withDefaults(defineProps<{ flush?: boolean }>(), { flush: false })
defineSlots<{
  header?: unknown
  default?: unknown
}>()
</script>

<template>
  <section class="card" :class="{ 'card--flush': props.flush }">
    <header v-if="$slots.header" class="card__head">
      <slot name="header" />
    </header>
    <div class="card__body">
      <slot />
    </div>
  </section>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.card {
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);

  &__head {
    display: flex;
    align-items: center;
    gap: $space-2;
    padding: $space-3 $space-4;
    border-bottom: $border solid var(--ink);
    background: var(--head-bg);
  }

  &__body {
    padding: $space-4;
  }
}

// flush: body with no padding, so full-bleed rows (e.g. schedule rows) reach
// the card edges instead of sitting in a padded gutter.
.card--flush .card__body {
  padding: 0;
}
</style>