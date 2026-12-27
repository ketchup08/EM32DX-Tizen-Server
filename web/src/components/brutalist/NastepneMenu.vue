<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import Button from './Button.vue'
import { useNastepne } from '../../composables/useNastepne'
import type { TimelineEntry } from '../../api'

/**
 * The Następne (Next) control and its menu: the frame's timeline — the work
 * shown now (highlighted), what comes next, and the recent history — with a
 * show-now on each entry and Skip next / Back for the menu. It opens by name
 * and acts by name; every answer is applied at once and then refreshed, and it
 * tells its card to refresh the frame's picture after an action.
 */
const props = defineProps<{
  /** The frame's user-given name: every call addresses the panel by it. */
  name: string
  /** The panel is busy (an action in flight elsewhere): the menu waits. */
  busy?: boolean
}>()

const emit = defineEmits<{ changed: [] }>()

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLElement | null>(null)
const { timeline, open, loading, busy, error, toggle, close, show, skip, back } = useNastepne(props.name, () => emit('changed'))

const locked = computed(() => busy.value || !!props.busy)
const recent = computed(() => timeline.value?.recent.slice(0, 10) ?? [])

function onDocumentDown(event: PointerEvent) {
  if (!open.value) return
  if (root.value && !root.value.contains(event.target as Node)) close()
}
function closeMenu(refocus = false) {
  close()
  if (refocus) trigger.value?.focus()
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) closeMenu(true)
}
onMounted(() => {
  document.addEventListener('pointerdown', onDocumentDown)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentDown)
  document.removeEventListener('keydown', onKey)
})

function actionText(action: TimelineEntry['action']): string {
  switch (action) {
    case 'show':
      return 'Shown now'
    case 'skip':
      return 'Skipped to'
    case 'back':
      return 'Went back'
    default:
      return ''
  }
}

function at(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <div ref="root" class="menu">
    <button
      ref="trigger"
      type="button"
      class="menu__trigger"
      :class="{ 'menu__trigger--open': open }"
      :aria-expanded="open"
      aria-haspopup="menu"
      :disabled="locked"
      @click="toggle"
    >
      <span class="menu__label">Następne</span>
      <span class="menu__caret" aria-hidden="true">{{ open ? '↑' : '↓' }}</span>
    </button>

    <div v-if="open" class="menu__panel" role="menu" aria-label="Następne">
      <div class="menu__head">
        <span class="menu__title">Następne · {{ name }}</span>
        <button type="button" class="menu__close" aria-label="Close menu" @click="closeMenu(true)">✕</button>
      </div>

      <p v-if="loading && !timeline" class="menu__status">Loading…</p>
      <p v-else-if="error" class="menu__status menu__status--bad" role="alert">{{ error }}</p>

      <template v-if="timeline">
        <section class="menu__group">
          <h3 class="menu__heading">Now</h3>
          <div v-if="timeline.current" class="entry entry--current" aria-current="true">
            <span class="entry__label">{{ timeline.current.title || 'No title' }}</span>
            <span class="entry__detail">Shown now</span>
          </div>
          <p v-else class="menu__empty">No picture yet.</p>
        </section>

        <section class="menu__group">
          <h3 class="menu__heading">Up next</h3>
          <ul class="menu__list">
            <li v-for="(work, i) in timeline.upcoming" :key="`${work.pictureId}-${i}`">
              <button type="button" class="entry" role="menuitem" :disabled="locked" @click="show(work.pictureId)">
                <span class="entry__label">{{ work.title || 'No title' }}</span>
                <span class="entry__detail">Show now{{ i === 0 ? ' · next' : '' }}</span>
              </button>
            </li>
          </ul>
          <p v-if="!timeline.upcoming.length" class="menu__empty">Nothing scheduled ahead.</p>
        </section>

        <section class="menu__group">
          <h3 class="menu__heading">History</h3>
          <ul class="menu__list">
            <li v-for="(entry, i) in recent" :key="`${entry.at}-${entry.pictureId ?? entry.action ?? i}`">
              <button
                v-if="entry.pictureId"
                type="button"
                class="entry"
                role="menuitem"
                :disabled="locked"
                @click="show(entry.pictureId)"
              >
                <span class="entry__label">{{ entry.title || 'No title' }}</span>
                <span class="entry__detail">{{ entry.action ? actionText(entry.action) : at(entry.at) }}</span>
              </button>
              <span v-else class="entry entry--static">
                <span class="entry__label">{{ entry.title || 'History' }}</span>
                <span class="entry__detail">{{ at(entry.at) }}</span>
              </span>
            </li>
          </ul>
          <p v-if="!timeline.recent.length" class="menu__empty">No recent pictures.</p>
        </section>

        <div class="menu__actions">
          <Button size="sm" :disabled="locked || !timeline.upcoming.length" @click="skip">Skip next</Button>
          <Button size="sm" :disabled="locked || !timeline.recent.length" @click="back">Back</Button>
        </div>
      </template>

      <p v-else-if="!loading" class="menu__empty">No timeline yet.</p>
    </div>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.menu {
  position: relative;
  display: inline-flex;
}

.menu__trigger {
  position: relative;
  z-index: 20; // above the card's "open panel" overlay, which covers the card
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  padding: $space-2 $space-3;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $space-1 $space-1 0 var(--ink);
  color: var(--ink);
  font: inherit;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;

  &:hover {
    background: var(--head-bg);
  }

  &:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  &:focus-visible {
    outline: $border solid var(--accent);
    outline-offset: 2px;
  }
}

// The label stays on one line; the caret sits beside it, never under it.
.menu__label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.menu__caret {
  font-size: $fs-micro;
}

.menu__trigger--open {
  background: var(--accent);
  color: var(--accent-ink);
}

.menu__panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: min(21rem, calc(100vw - 2rem));
  max-height: min(32rem, calc(100vh - 4rem));
  overflow-y: auto;
  padding: $space-2;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
}

.menu__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $space-2;
  min-width: 0;
  padding: $space-1 $space-2 $space-2;
  border-bottom: $border-thin solid var(--ink);
}

.menu__title {
  min-width: 0;
  overflow: hidden;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.menu__close {
  background: none;
  border: 0;
  color: var(--ink);
  font: inherit;
  font-size: $fs-body;
  line-height: 1;
  cursor: pointer;
}

.menu__group {
  padding: $space-2 $space-1 $space-1;
}

.menu__heading {
  margin: 0 0 $space-1;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.menu__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.menu__status,
.menu__empty {
  margin: 0;
  padding: $space-2;
  font-size: $fs-body;
  font-weight: 700;
}

.menu__status--bad {
  color: #b00020;
}

// One label per line, its detail under it: the label never wraps and is never
// pushed off by the detail line.
.entry {
  display: block;
  width: 100%;
  padding: $space-2 $space-1;
  background: none;
  border: 0;
  border-bottom: $border-thin solid var(--line);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:last-child {
    border-bottom: 0;
  }

  &:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  &:hover:not(:disabled) {
    background: var(--head-bg);
  }

  &:focus-visible {
    outline: $border solid var(--accent);
    outline-offset: -2px;
  }
}

.entry--current {
  background: var(--accent);
  color: var(--accent-ink);
  border-bottom-color: var(--accent-ink);
  font-weight: 900;
}

.entry--static {
  cursor: default;
}

.entry__label {
  display: block;
  // The label never wraps and never gets pushed off by the detail line.
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entry__detail {
  display: block;
  margin-top: 2px;
  font-size: $fs-micro;
  font-weight: 700;
  opacity: 0.85;
}

.menu__actions {
  display: flex;
  gap: $space-2;
  padding: $space-2 $space-1 $space-1;
  border-top: $border solid var(--ink);
  margin-top: $space-1;
}
</style>