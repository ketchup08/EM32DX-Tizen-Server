<script setup lang="ts">
/*
 * The shared shape of every form element: a legend over the control, an
 * optional small footer line under it (e.g. "dark tones lifted 1.024").
 * The control itself comes in through the slot; its look is styled here
 * once, so every field reads like the Address field.
 */
defineProps<{ label: string; footer?: string; raw?: boolean }>()
</script>

<template>
  <label class="field">
    <span class="field__label">{{ label }}<sup v-if="raw">raw</sup></span>
    <slot />
    <span v-if="footer" class="field__footer">{{ footer }}</span>
  </label>
</template>

<style lang="scss" scoped>
@use '../../../styles/brutalist/_variables' as *;

.field {
  display: grid;
  gap: $space-1;
}

.field__label {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);

  sup {
    font-size: 0.65em;
    margin-left: 0.1em;
  }
}

.field__footer {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.field :deep(input),
.field :deep(select) {
  font: inherit;
  font-size: $fs-emphasis;
  font-weight: 700;
  letter-spacing: normal;
  text-transform: none;
  padding: $space-2 $space-3;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
}

.field :deep(input:disabled) {
  color: var(--muted);
  background: var(--head-bg);
}
</style>
