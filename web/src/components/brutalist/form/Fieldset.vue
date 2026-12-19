<script setup lang="ts">
/*
 * A bordered group of fields with its legend, e.g. the panel's Rendering
 * options inside the edit-panel form.
 */
defineProps<{ legend: string }>()
</script>

<template>
  <fieldset class="fieldset">
    <legend>{{ legend }}</legend>
    <slot />
  </fieldset>
</template>

<style lang="scss" scoped>
@use '../../../styles/brutalist/_variables' as *;

.fieldset {
  display: grid;
  gap: $space-3;
  margin: 0;
  border: $border solid var(--ink);
  padding: $space-3 $space-4;
}

.fieldset legend {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 0 $space-2;
}
</style>
