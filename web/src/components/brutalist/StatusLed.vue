<script setup lang="ts">
import type { PanelStatusKind } from '../../panel-status'

/*
 * A panel's status light, the only place a status kind gets its colour:
 * green awake, green pulsing while working, yellow asleep (Wi-Fi sleep),
 * grey in deep sleep, blue pending, red late or not set up. The edge is
 * --led-edge (ink by default; the dark rail sets its own background), so the
 * same light reads on cards and in the sidebar.
 */
const props = withDefaults(defineProps<{ kind: PanelStatusKind; size?: number }>(), { size: 10 })
</script>

<template>
  <span class="led" :class="`led--${props.kind}`" :style="{ width: `${props.size}px`, height: `${props.size}px` }" aria-hidden="true" />
</template>

<style lang="scss" scoped>
@use 'sass:map';
@use '../../styles/brutalist/_variables' as *;

.led {
  display: inline-block;
  flex: none;
  box-sizing: border-box;
  border: $border-thin solid var(--led-edge, var(--ink));
}

.led--awake {
  background: map.get($status, green);
}

.led--working {
  background: map.get($status, green);
  animation: led-pulse 1.2s ease-in-out infinite;
}

.led--pending {
  background: map.get($status, blue);
}

.led--late,
.led--setup {
  background: map.get($status, red);
}

.led--asleep {
  background: map.get($status, yellow);
}

.led--deep {
  background: map.get($status, grey);
}

@keyframes led-pulse {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .led--working {
    animation: none;
  }
}
</style>
