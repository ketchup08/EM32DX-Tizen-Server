<script setup lang="ts">
/*
 * A collapsible section (a disclosure): "Advanced" options under their
 * summary. Opens and closes by the native details behaviour.
 */
defineProps<{ summary: string; open?: boolean }>()
</script>

<template>
  <details class="disclosure" :open="open">
    <summary>{{ summary }}</summary>
    <div class="disclosure__body">
      <slot />
    </div>
  </details>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.disclosure summary {
  cursor: pointer;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.disclosure__body {
  margin-top: $space-2;
}
</style>
