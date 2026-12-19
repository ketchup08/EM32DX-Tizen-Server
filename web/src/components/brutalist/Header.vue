<script setup lang="ts">
interface Props {
  title?: string
  subheader?: string
}

defineProps<Props>()
defineSlots<{
  title?: unknown
  subheader?: unknown
  aside?: unknown
}>()
</script>

<template>
  <header class="head">
    <div class="head__text">
      <h1 class="head__title">
        <slot name="title">{{ title }}</slot>
      </h1>
      <p v-if="subheader || $slots.subheader" class="head__sub">
        <slot name="subheader">{{ subheader }}</slot>
      </p>
    </div>
    <div v-if="$slots.aside" class="head__aside">
      <slot name="aside" />
    </div>
  </header>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $space-4;
  flex-wrap: wrap;
  padding-bottom: $space-4;
  border-bottom: $border solid var(--ink);
}

.head__text {
  min-width: 0;
}

.head__title {
  margin: 0;
  font-size: $fs-display;
  font-weight: 900;
  letter-spacing: -0.03em;
  text-transform: uppercase;
}

.head__sub {
  margin: $space-1 0 0;
  font-size: $fs-emphasis;
  font-weight: 700;
  color: var(--muted);
}

.head__aside {
  display: flex;
  align-items: center;
  gap: $space-2;
}
</style>