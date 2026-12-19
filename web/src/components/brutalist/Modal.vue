<script setup lang="ts">
defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
defineSlots<{ default?: unknown; footer?: unknown }>()
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" :aria-label="title">
      <header class="modal__head">
        <h2>{{ title }}</h2>
        <button class="modal__x" type="button" aria-label="Close" @click="emit('close')">×</button>
      </header>
      <div class="modal__body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="modal__foot">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(17, 17, 17, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: $space-6 $space-4;
  overflow: auto;
  z-index: 10;
}

.modal {
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  width: min(100%, 560px);
}

.modal__head {
  display: flex;
  align-items: center;
  gap: $space-2;
  padding: $space-3 $space-4;
  border-bottom: $border solid var(--ink);
  background: var(--head-bg);

  h2 {
    margin: 0;
    font-size: $fs-body;
    font-weight: 900;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
}

.modal__x {
  margin-left: auto;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  font-size: $fs-emphasis;
  font-weight: 900;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
  cursor: pointer;

  &:hover {
    background: var(--accent);
  }
}

.modal__body {
  padding: $space-4;
}

.modal__foot {
  display: flex;
  align-items: center;
  gap: $space-3;
  padding: $space-3 $space-4;
  border-top: $border solid var(--ink);
  background: var(--head-bg);
}
</style>
