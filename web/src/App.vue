<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { PanelWithStatus } from './api'
import BottomBar from './components/brutalist/BottomBar.vue'
import Icon from './components/brutalist/Icon.vue'
import IconSprite from './components/brutalist/IconSprite.vue'
import PanelRow from './components/brutalist/PanelRow.vue'
import Sidebar from './components/brutalist/Sidebar.vue'
import Topbar from './components/brutalist/Topbar.vue'
import type { NavItem } from './components/brutalist/nav'
import { connected } from './live'
import { providePanels } from './panels'

const { panels } = providePanels()
const route = useRoute()
const router = useRouter()

// Sidebar renders plain <a href>, so the app's links carry the hash router's '#'.
const navItems: NavItem[] = [
  { key: 'home', label: 'Home', icon: 'home', href: '#/' },
  { key: 'certificates', label: 'Certificates', short: 'Cert', icon: 'shield', href: '#/certificates' },
  { key: 'api', label: 'API', icon: 'code', href: '/docs' },
]

/** Only the page itself: on a panel's page the panel row is highlighted instead. */
const activeNav = computed(() => (route.name === 'home' || route.name === 'certificates' ? route.name : undefined))

const panelId = computed(() => (route.name === 'panel' ? String(route.params.id) : null))

const crumb = computed(() => {
  switch (route.name) {
    case 'certificates':
      return 'Certificates'
    case 'about':
      return 'About'
    case 'panel': {
      const p = panels.value.find((p) => p.panel.id === panelId.value)
      return `Home / ${p?.panel.name ?? '…'}`
    }
    default:
      return 'Home'
  }
})

/** A sleep whose end is this long gone counts as a late check-in. */
const LATE_MS = 5 * 60_000

function status({ status }: PanelWithStatus): 'awake' | 'asleep' | 'late' {
  const s = status.state
  if (!s.active) return 'late'
  if (s.asleep) {
    if (s.wakeAt && Date.parse(s.wakeAt) < Date.now() - LATE_MS) return 'late'
    return 'asleep'
  }
  return 'awake'
}

function battery({ status }: PanelWithStatus): string {
  return status.state.battery === null ? '—' : `${status.state.battery}%`
}

/** While asleep: when it wakes, as HH:MM. */
function next({ status }: PanelWithStatus): string | undefined {
  const s = status.state
  if (!s.asleep || !s.wakeAt) return undefined
  return new Date(s.wakeAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const barPanels = computed(() =>
  panels.value.map((p) => ({
    name: p.panel.name,
    status: status(p),
    href: `#/panels/${p.panel.id}`,
    active: p.panel.id === panelId.value,
  })),
)
</script>

<template>
  <IconSprite />
  <div class="shell">
    <Sidebar class="shell__sidebar" :items="navItems" :active="activeNav" @add="router.push('/')">
      <template #panels>
        <RouterLink v-for="p in panels" :key="p.panel.id" :to="`/panels/${p.panel.id}`" class="shell__panel">
          <PanelRow :name="p.panel.name" :status="status(p)" :battery="battery(p)" :next="next(p)" :active="p.panel.id === panelId" />
        </RouterLink>
      </template>
      <template #footer>
        <a class="sidebar__gh" href="https://github.com/lolamtisch/EM32DX-Tizen-Server" target="_blank" rel="noopener" aria-label="GitHub">
          <Icon name="github" :size="18" />
        </a>
      </template>
    </Sidebar>

    <div class="shell__main">
      <Topbar :crumb="crumb" :live="connected" />
      <main class="content">
        <RouterView />
      </main>
    </div>

    <BottomBar class="shell__bottombar" :items="navItems" :active="activeNav" :panels="barPanels" />
  </div>
</template>

<style lang="scss" scoped>
.shell {
  display: flex;
  min-height: 100vh;
}

// The rail stays put while the content scrolls; a long panel list scrolls inside it.
.shell__sidebar {
  position: sticky;
  top: 0;
  height: 100vh;
  align-self: flex-start;
  overflow-y: auto;
}

.shell__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.shell__panel {
  display: block;
  margin-bottom: 5px;
  text-decoration: none;
  color: inherit;
}

.shell .shell__bottombar {
  display: none;
}

.content {
  width: 100%;
  max-width: 1300px;
  margin: 0 auto;
  padding: 22px 26px 40px;
  box-sizing: border-box;
}

// As in the mock: below 900px the rail gives way to the bottom bar.
@media (max-width: 900px) {
  .shell .shell__sidebar {
    display: none;
  }

  .shell .shell__bottombar {
    display: flex;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 10;
  }

  .content {
    padding: 20px 18px 92px;
  }
}
</style>

<style>
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 15px/1.4 ui-sans-serif, system-ui, 'Helvetica Neue', Arial, sans-serif;
}

/* The views' old look, until each is redesigned: kept inside the content so
   it does not reach the brutalist shell (whose Card also uses .card). */
.content .card {
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0 1rem 1rem;
  margin: 1rem 0;
}
.content button {
  margin: 0.25rem 0.5rem 0.25rem 0;
}
.content button.secondary {
  background: none;
}
.content button.danger {
  color: #a00;
}
.content table {
  border-collapse: collapse;
  margin-bottom: 1rem;
}
.content th,
.content td {
  text-align: left;
  padding: 0.25rem 1rem 0.25rem 0;
}
.content .error {
  color: #a00;
}
.content .warning {
  color: #8a5a00;
}
.content .notice {
  color: #070;
}
.content .hint {
  color: #666;
  font-size: 0.9em;
}
</style>
