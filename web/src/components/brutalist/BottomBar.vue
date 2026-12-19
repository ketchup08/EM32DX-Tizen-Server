<script setup lang="ts">
import Icon from './Icon.vue'
import type { NavItem } from './nav'

export interface BarPanel {
  name: string
  status?: 'awake' | 'asleep' | 'late'
}

defineProps<{ items: NavItem[]; active?: string; panels?: BarPanel[] }>()
</script>

<template>
  <!-- The mobile rail: navigation and panels on one level, spread apart. -->
  <nav class="bar">
    <a v-for="item in items" :key="item.key" :href="item.href" class="bar__item" :class="{ 'is-on': item.key === active }">
      <Icon :name="item.icon" :size="18" />{{ item.short ?? item.label }}
    </a>
    <span class="bar__divider" aria-hidden="true" />
    <button v-for="(p, i) in panels ?? []" :key="i" class="bar__item bar__panel" type="button">
      <span class="bar__led" :class="p.status ?? 'awake'" />
      <span class="bar__pname">{{ p.name }}</span>
    </button>
  </nav>
</template>

<style lang="scss" scoped>
/* Same dark rail as the desktop sidebar, bottom-anchored, one level. */
.bar {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 4px;
  min-height: 58px;
  padding: 6px 10px;
  box-sizing: border-box;
  background: var(--side-bg);
  color: var(--side-ink);
  border-top: 3px solid rgba(255, 255, 255, 0.14);
}

.bar__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 10px;
  color: var(--side-ink);
  text-decoration: none;
  font: inherit;
  font-size: 9.5px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  background: transparent;
  border: 3px solid transparent;
  cursor: pointer;

  &.is-on {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--side-bg);
  }
}

/* Panel tiles: the 60px width, with the hover ring on top. */
.bar__divider {
  flex: 0 0 3px;
  margin: 6px 0;
  background: rgba(255, 255, 255, 0.14);
}

.bar__panel {
  width: 60px;
  flex: 0 0 60px;

  &:hover {
    border-color: rgba(223, 230, 234, 0.4);
  }
}

.bar__led {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  background: #35d07f;
  border: 2px solid var(--side-bg);

  &.asleep {
    background: #d8a13c;
  }

  &.late {
    background: #ef6a5e;
  }
}

.bar__pname {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 9.5px;
  font-weight: 900;
}
</style>
