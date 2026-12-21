<script setup lang="ts">
import Icon from './Icon.vue'

interface Props {
  variant?: 'default' | 'primary' | 'add' | 'danger'
  size?: 'md' | 'sm'
  icon?: string
  disabled?: boolean
  /** Dashed outline, for secondary actions like "+ Add panel". */
  dashed?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'default',
  size: 'md',
  disabled: false,
  dashed: false,
})
</script>

<template>
  <button
    type="button"
    class="btn"
    :class="[
      `btn--${props.variant}`,
      `btn--${props.size}`,
      { 'btn--dashed': props.dashed },
    ]"
    :disabled="props.disabled"
  >
    <Icon v-if="props.icon" :name="props.icon" />
    <slot />
  </button>
</template>

<style lang="scss" scoped>
@use 'sass:map';
@use '../../styles/brutalist/_variables' as *;

.btn {
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  font: inherit;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: $space-3 $space-4;
  border: $border solid var(--ink);
  background: var(--card);
  color: var(--ink);
  cursor: pointer;
  box-shadow: $button-shadow $button-shadow 0 var(--ink);

  &:active:not(:disabled) {
    transform: translate(3px, 3px);
    box-shadow: 1px 1px 0 var(--ink);
  }
}

.btn--primary {
  background: var(--accent);
  color: var(--accent-ink);
}

// "Add" actions: accent fill with a plus icon is the convention, but the
// variant is named so callers can be explicit about intent.
.btn--add {
  background: var(--accent);
  color: var(--accent-ink);
}

.btn--danger {
  background: map.get($status, red);
  color: #fff;
}

.btn--dashed {
  background: transparent;
  color: var(--muted);
  border-style: dashed;
  box-shadow: none;
}

.btn--sm {
  font-size: $fs-micro;
  padding: $space-2 $space-3;
}

.btn[disabled] {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>