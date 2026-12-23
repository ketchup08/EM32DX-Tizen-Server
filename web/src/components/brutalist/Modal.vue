<script lang="ts">
/** The dialogs open, the last on top. */
const open: ((e: KeyboardEvent) => void)[] = []
</script>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useId } from 'vue'

defineProps<{ title: string; bareAside?: boolean }>()
const emit = defineEmits<{ close: [] }>()
defineSlots<{ default?: unknown; footer?: unknown; aside?: unknown }>()

const titleId = useId()
const dialog = ref<HTMLElement | null>(null)
let before: Element | null = null

// Escape closes the topmost dialog only (one may open over another); focus moves into the dialog while it is open and back where it was after.
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && open.at(-1) === onKey) emit('close')
}
onMounted(async () => {
  before = document.activeElement
  open.push(onKey)
  document.addEventListener('keydown', onKey)
  await nextTick()
  dialog.value?.focus()
})
onUnmounted(() => {
  open.splice(open.indexOf(onKey), 1)
  document.removeEventListener('keydown', onKey)
  if (before instanceof HTMLElement) before.focus()
})
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="modal-wrap">
      <div ref="dialog" class="modal" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1">
        <header class="modal__head">
          <h2 :id="titleId">{{ title }}</h2>
          <button class="modal__x" type="button" aria-label="Close" @click="emit('close')">×</button>
        </header>
        <div class="modal__body">
          <slot />
        </div>
        <footer v-if="$slots.footer" class="modal__foot">
          <slot name="footer" />
        </footer>
      </div>
      <!-- The aside: content that belongs to the dialog but lives beside it
           in its own box (e.g. the entry's picture). -->
      <aside v-if="$slots.aside" class="modal__aside" :class="{ 'modal__aside--bare': bareAside }">
        <slot name="aside" />
      </aside>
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
  padding: $space-6 $space-4;
  overflow: auto;
  z-index: 10;
}

.modal-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  justify-content: center;
  gap: $space-4;
  width: 100%;
  // Centred by its margins, not the backdrop's alignment: taller than the
  // screen, it scrolls from its top instead of losing it.
  margin: auto;
}

.modal {
  flex: 0 1 560px;
  min-width: 0;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  outline: none;
}

.modal__aside {
  flex: 0 1 300px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: $space-3;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  padding: $space-4;
}

// Bare: no box — the aside's content (e.g. the picture) floats on the scrim.
.modal__aside--bare {
  border: 0;
  box-shadow: none;
  padding: 0;
  background: none;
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
  flex-wrap: wrap;
  align-items: center;
  gap: $space-3;
  padding: $space-3 $space-4;
  border-top: $border solid var(--ink);
  background: var(--head-bg);
}
</style>
