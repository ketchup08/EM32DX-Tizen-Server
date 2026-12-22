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
import { provideStore } from './store'
import { batteryShort, panelStatus } from './panel-status'

const { panels } = provideStore()
const route = useRoute()
const router = useRouter()

// Sidebar renders plain <a href>, so the app's links carry the hash router's '#'.
const navItems: NavItem[] = [
  { key: 'home', label: 'Home', icon: 'home', href: '#/' },
  { key: 'playlists', label: 'Playlists', short: 'Lists', icon: 'playlist', href: '#/playlists' },
  { key: 'certificates', label: 'Certificates', short: 'Cert', icon: 'shield', href: '#/certificates' },
]

/** Only the page itself: on a panel's page the panel row is highlighted instead. */
const activeNav = computed(() => {
  if (route.name === 'playlist') return 'playlists'
  return route.name === 'home' || route.name === 'playlists' || route.name === 'certificates' ? route.name : undefined
})

const panelId = computed(() => (route.meta.panel ? String(route.params.id) : null))

const crumb = computed(() => {
  if (panelId.value) {
    const p = panels.value.find((p) => p.panel.id === panelId.value)
    return `Home / ${p?.panel.name ?? '…'}`
  }
  switch (route.name) {
    case 'playlists':
    case 'playlist':
      return 'Playlists'
    case 'certificates':
      return 'Certificates'
    case 'about':
      return 'About'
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
        <a class="sidebar__api" href="/docs"><Icon name="code" :size="15" />API</a>
      </template>
    </Sidebar>

    <div class="shell__main">
      <header class="shell__header">
        <Topbar :crumb="crumb" :live="connected" />
      </header>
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
  min-height: 100dvh;
}

// The rail stays put while the content scrolls; a long panel list scrolls inside it.
.shell__sidebar {
  position: sticky;
  top: 0;
  height: 100vh;
  height: 100dvh;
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
  // The header stays with the user while the page scrolls; the bottom bar is
  // fixed, so the content reserves room for both (plus the notch/home indicator).
  .shell__header {
    position: sticky;
    top: 0;
    z-index: 4;
    /* Fill the notch/status-bar area in standalone mode; zero in a browser. */
    padding-top: env(safe-area-inset-top, 0px);
    background: var(--side-bg);
  }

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
    padding: 20px 18px calc(92px + env(safe-area-inset-bottom, 0px));
  }
}
</style>

<style>
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 15px/1.4 ui-sans-serif, system-ui, 'Helvetica Neue', Arial, sans-serif;
  /* iOS inflates text when the viewport is rotated; keep the designed sizes. */
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}
</style>
