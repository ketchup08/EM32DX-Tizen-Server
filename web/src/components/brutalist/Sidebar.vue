<script setup lang="ts">
import Button from './Button.vue'
import Icon from './Icon.vue'
import type { NavItem } from './nav'

defineProps<{ items: NavItem[]; active?: string }>()
defineEmits<{ add: [] }>()
defineSlots<{ panels?: unknown; footer?: unknown }>()
</script>

<template>
  <!-- The app rail: nav straight in (no header), the panels, and a footer. -->
  <aside class="sidebar">
    <nav class="sidebar__nav">
      <a v-for="item in items" :key="item.key" :href="item.href" :class="{ 'is-on': item.key === active }">
        <Icon :name="item.icon" :size="15" />{{ item.label }}
      </a>
    </nav>

    <div class="sidebar__label">Your Panels</div>

    <slot name="panels" />

    <Button class="sidebar__add" size="sm" dashed @click="$emit('add')">+ Add panel</Button>

    <div class="sidebar__foot">
      <slot name="footer" />
    </div>
  </aside>
</template>

<style lang="scss" scoped>
/* The rail from the brutalist north mock: dark, 272px, no header. */
.sidebar {
  width: 272px;
  flex: 0 0 272px;
  box-sizing: border-box;
  background: var(--side-bg);
  color: var(--side-ink);
  display: flex;
  flex-direction: column;
  padding: 18px 14px;
}

.sidebar__nav {
  display: grid;
  gap: 6px;
  margin: 16px 0 22px;
}

.sidebar__nav a {
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 10px 11px;
  color: var(--side-ink);
  text-decoration: none;
  font-size: 12.5px;
  font-weight: 900;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  border: 3px solid transparent;

  &:hover:not(.is-on) {
    border-color: var(--side-ink);
  }

  &.is-on {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--side-bg);
  }
}

.sidebar__label {
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--side-sub);
  padding: 0 10px 8px;
}

/* On the dark rail the button's default ink border and muted text would
   disappear, so it gets a light dashed outline and air below it. */
.sidebar .sidebar__add {
  justify-content: center;
  margin: 14px 10px 16px;
  padding: 11px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: rgba(255, 255, 255, 0.7);
  border-color: rgba(255, 255, 255, 0.22);

  &:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
}

.sidebar__foot {
  margin-top: auto;
  padding: 14px 10px 0;
  border-top: 3px solid rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  gap: 10px;
}

:slotted(.sidebar__gh) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--side-ink);

  &:hover {
    border-color: var(--side-ink);
  }
}

:slotted(.sidebar__api) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--side-ink);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  text-decoration: none;

  &:hover {
    color: var(--accent);
  }
}
</style>
