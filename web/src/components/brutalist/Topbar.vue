<script setup lang="ts">
import { useTheme } from '../../composables/useTheme'

/* The detail page's dark topbar: breadcrumb, live pill (while `live`), theme switcher. */
defineProps<{ crumb: string; live?: boolean }>()

const { label, toggle } = useTheme()
</script>

<template>
  <div class="topbar">
    <span class="topbar__crumb">{{ crumb }}</span>
    <span v-if="live" class="topbar__live"><i />Live</span>
    <button class="topbar__theme" type="button" @click="toggle">Theme: {{ label }}</button>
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

@media (max-width: 900px) {
  .topbar {
    flex: 0 0 auto;
    height: auto;
    min-height: 58px;
    padding: 10px 14px;
    gap: 10px;
  }

  .topbar__crumb {
    font-size: 10.5px;
  }

  .topbar__theme {
    padding: 8px 9px;
    font-size: 9px;
  }

  .topbar__live {
    padding: 5px 8px;
    font-size: 9.5px;
  }
}
</style>
