<script setup lang="ts">
import type { PanelStatusKind } from '../../panel-status'
import StatusLed from './StatusLed.vue'

interface Props {
  name: string
  kind: PanelStatusKind
  /** The small line under the name, from panelStatus(): 'deep sleep · 06:30'. */
  line: string
  battery: string
  active?: boolean
}

const props = withDefaults(defineProps<Props>(), { active: false })
</script>

<template>
  <div class="panel-row" :class="{ 'panel-row--active': props.active }">
    <StatusLed :kind="props.kind" :size="10" />
    <div>
      <div class="panel-row__name">{{ props.name }}</div>
      <div class="panel-row__status">{{ props.line }}</div>
    </div>
    <span class="panel-row__batt">{{ props.battery }}</span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.panel-row {
  display: grid;
  grid-template-columns: 10px 1fr auto;
  gap: $space-2;
  align-items: center;
  padding: $space-3;
  border: $border-thin solid transparent;
  // Rows sit on the dark sidebar, so the text is light, not the default ink,
  // and the status light's edge is the rail's colour.
  color: var(--side-ink);
  --led-edge: var(--side-bg);

  &--active {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--side-bg);

    .panel-row__status {
      color: var(--accent-soft);
    }
  }
}

.panel-row__name {
  font-size: $fs-emphasis;
  font-weight: 900;
}

.panel-row__status {
  font-size: $fs-micro;
  color: var(--side-sub);
  margin-top: 1px;
}

.panel-row__batt {
  font-size: $fs-body;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
</style>