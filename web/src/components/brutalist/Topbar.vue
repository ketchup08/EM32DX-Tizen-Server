<script setup lang="ts">
import { useTheme } from '../../composables/useTheme'

/* The detail page's dark topbar: breadcrumb, live pill (while `live`), theme switcher. */
defineProps<{ crumb: string; live?: boolean }>()

const { label, toggle } = useTheme()
</script>

<template>
  <div class="topbar">
    <span class="topbar__crumb">{{ crumb }}</span>
    <span v-if="live" class="topbar__live" title="Live"><i /><span class="topbar__wide">Live</span></span>
    <button class="topbar__theme" type="button" :aria-label="`Theme: ${label}`" @click="toggle"><span class="topbar__wide">Theme: </span>{{ label }}</button>
  </div>
</template>

<style scoped lang="scss">
@use 'sass:map';
@use '../../styles/brutalist/_variables' as *;

.topbar {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 58px;
  flex: 0 0 58px;
  padding: 0 22px;
  box-sizing: border-box;
  background: var(--side-bg);
  color: var(--side-ink);
}

.topbar__crumb {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.75;
}

.topbar__live {
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  margin-left: auto;
  padding: 6px 10px;
  background: var(--live-bg);
  color: var(--live-ink);
  border: $border solid var(--side-bg);
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  white-space: nowrap;

  i {
    width: 9px;
    height: 9px;
    background: map.get($status, green); // the "live" signal: the status green
    border: $border-thin solid var(--live-ink);
  }
}

.topbar__theme {
  margin-left: $space-2;
  padding: $space-2 11px;
  background: var(--side-ink);
  color: var(--side-bg);
  border: $border-thin solid var(--side-ink);
  font: inherit;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;

  &:hover {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent);
  }
}

// Without the live pill the switcher still sits on the right.
.topbar__crumb + .topbar__theme {
  margin-left: auto;
}

.topbar__theme {
  flex-shrink: 0;
  white-space: nowrap;
}

// Below 900px the topbar is the only header (the sidebar gives way to the bottom bar):
// the same inset as the content, a little shorter.
@media (max-width: 900px) {
  .topbar {
    height: 50px;
    flex-basis: 50px;
    padding: 0 18px;
  }
}

// Phone: the crumb gets the room; the pill is just its light, the switcher just its value.
@media (max-width: 560px) {
  .topbar {
    gap: $space-2;
  }

  .topbar__wide {
    display: none;
  }

  .topbar__live {
    padding: 6px;
  }
}
</style>
