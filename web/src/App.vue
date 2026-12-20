<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BottomBar from './components/brutalist/BottomBar.vue'
import Icon from './components/brutalist/Icon.vue'
import IconSprite from './components/brutalist/IconSprite.vue'
import PanelRow from './components/brutalist/PanelRow.vue'
import Sidebar from './components/brutalist/Sidebar.vue'
import Topbar from './components/brutalist/Topbar.vue'
import type { NavItem } from './components/brutalist/nav'
import { connected } from './live'
import { providePanels } from './panels'
import { batteryShort, panelStatus } from './panel-status'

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

/** Each panel with its status, worked out once for the sidebar and the bottom bar. */
const rows = computed(() => panels.value.map((p) => ({ p, status: panelStatus(p) })))

const barPanels = computed(() =>
  rows.value.map(({ p, status }) => ({
    name: p.panel.name,
    kind: status.kind,
    href: `#/panels/${p.panel.id}`,
    active: p.panel.id === panelId.value,
  })),
)
</script>

<template>
  <IconSprite />
  <div class="shell">
    <Sidebar class="shell__sidebar" :items="navItems" :active="activeNav" @add="router.push({ name: 'home', query: { add: '1' } })">
      <template #panels>
        <RouterLink v-for="{ p, status } in rows" :key="p.panel.id" :to="`/panels/${p.panel.id}`" class="shell__panel">
          <PanelRow :name="p.panel.name" :kind="status.kind" :line="status.line" :battery="batteryShort(p)" :active="p.panel.id === panelId" />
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
      <main class="content" :class="{ 'content--legacy': !route.meta.brutalist }">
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
    z-index: 5; // under modals (10)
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

/* The views' old look, until each is redesigned: only in views not yet
   migrated (route meta.brutalist), so it reaches neither the brutalist shell
   nor the migrated views (whose Card also uses .card). */
.content--legacy .card {
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0 1rem 1rem;
  margin: 1rem 0;
}
.content--legacy button {
  margin: 0.25rem 0.5rem 0.25rem 0;
}
.content--legacy button.secondary {
  background: none;
}
.content--legacy button.danger {
  color: #a00;
}
.content--legacy table {
  border-collapse: collapse;
  margin-bottom: 1rem;
}
.content--legacy th,
.content--legacy td {
  text-align: left;
  padding: 0.25rem 1rem 0.25rem 0;
}
.content--legacy .error {
  color: #a00;
}
.content--legacy .warning {
  color: #8a5a00;
}
.content--legacy .notice {
  color: #070;
}
.content--legacy .hint {
  color: #666;
  font-size: 0.9em;
}
</style>
