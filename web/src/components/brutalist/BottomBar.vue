<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { PanelStatusKind } from '../../panel-status'
import Icon from './Icon.vue'
import StatusLed from './StatusLed.vue'
import type { NavItem } from './nav'

export interface BarPanel {
  name: string
  kind?: PanelStatusKind
  /** Where tapping it goes; without one it renders as a plain button. */
  href?: string
  /** The panel open right now. */
  active?: boolean
}

const props = defineProps<{ items: NavItem[]; active?: string; panels?: BarPanel[] }>()

const bar = ref<HTMLElement | null>(null)

/** The panel tile that is open, if any; the bar keeps it in view when it scrolls. */
const activePanel = computed(() => props.panels?.findIndex((p) => p.active) ?? -1)

// The bar is a horizontal rail on phones: with many panels it scrolls instead
// of pushing the last ones off the screen. Keep the open panel visible.
async function revealActivePanel() {
  await nextTick()
  const el = bar.value
  const active = el?.querySelector<HTMLElement>('.bar__panel.is-on')
  if (!el || !active || el.scrollWidth <= el.clientWidth) return
  const left = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2
  el.scrollTo({ left: Math.max(0, left) })
}

watch(activePanel, revealActivePanel, { flush: 'post' })
onMounted(revealActivePanel)
</script>

<template>
  <!-- The mobile rail: navigation and panels on one level, spread apart. -->
  <nav ref="bar" class="bar">
    <a v-for="item in items" :key="item.key" :href="item.href" class="bar__item" :class="{ 'is-on': item.key === active }">
      <Icon :name="item.icon" :size="18" />{{ item.short ?? item.label }}
    </a>
    <span class="bar__divider" aria-hidden="true" />
    <!-- More panels than fit scroll sideways; the navigation stays put. -->
    <div class="bar__panels">
      <component
        :is="p.href ? 'a' : 'button'"
        v-for="(p, i) in panels ?? []"
        :key="i"
        class="bar__item bar__panel"
        :class="{ 'is-on': p.active }"
        :href="p.href"
        :type="p.href ? undefined : 'button'"
      >
        <StatusLed :kind="p.kind ?? 'awake'" :size="14" />
        <span class="bar__pname">{{ p.name }}</span>
      </component>
    </div>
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
  background: var(--side-bg);
  color: var(--side-ink);
  border-top: 3px solid rgba(255, 255, 255, 0.14);
  --led-edge: var(--side-bg);

  // A phone can have many panels; the rail scrolls instead of overflowing the
  // viewport and pushing the last tiles off the right edge.
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  padding-top: 6px;
  padding-right: max(10px, env(safe-area-inset-right, 0px));
  padding-bottom: max(6px, env(safe-area-inset-bottom, 0px));
  padding-left: max(10px, env(safe-area-inset-left, 0px));
}

.bar::-webkit-scrollbar {
  display: none;
}

.bar__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 10px;
  box-sizing: border-box;
  flex: 0 0 auto;
  min-width: 0;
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

// Spread apart while they fit; space-between falls back to the start once they overflow.
.bar__panels {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.bar__item {
  flex-shrink: 0;
}

.bar__panel {
  width: 72px;
  flex: 0 0 72px;
  min-width: 72px;
  box-sizing: border-box;

  &:hover:not(.is-on) {
    border-color: rgba(223, 230, 234, 0.4);
  }
}


.bar__pname {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 9.5px;
  font-weight: 900;
}
</style>
