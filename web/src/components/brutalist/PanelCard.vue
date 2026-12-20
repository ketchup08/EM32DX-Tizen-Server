<script setup lang="ts">
import Badge from './Badge.vue'
import Bar from './Bar.vue'
import Button from './Button.vue'
import Dot from './Dot.vue'

interface Props {
  name: string
  ip?: string
  status: 'awake' | 'asleep' | 'late'
  state: string
  /** The current picture; the box stays empty (placeholder colour) without one. */
  image?: string
  imageAlt?: string
  // Optional caption at the image's foot, e.g. "On screen since 16:05".
  since?: string
  /** Percent for the bar; no bar while unknown. */
  battery?: number | null
  batteryText: string
  nextAt?: string
  nextWhat?: string
  /** Where "Open panel" goes. */
  href?: string
  /** The upload is under way: the button waits. */
  busy?: boolean
  /** The screen stands upright: shown as a tall panel on the wall. */
  portrait?: boolean
}

const props = withDefaults(defineProps<Props>(), { href: '#', nextAt: '—' })
defineEmits<{ upload: [] }>()

const TONES = { awake: 'ok', asleep: 'warn', late: 'bad' } as const
const BADGES = { awake: 'Awake', asleep: 'Asleep', late: 'Check-in late' } as const
</script>

<template>
  <article class="panel-card">
    <!-- The panel on a wall: the stage is 16:9 for every card, so the grid
         stays even; the screen inside keeps its own shape, uncropped. -->
    <div class="panel-card__stage">
      <div class="panel-card__screen" :class="{ 'panel-card__screen--portrait': props.portrait }">
        <img v-if="props.image" :src="props.image" :alt="props.imageAlt ?? ''" />
      </div>
      <Badge><Dot :tone="TONES[props.status]" :size="8" /> {{ BADGES[props.status] }}</Badge>
      <Badge v-if="props.since" at="bottom" :loud="false">{{ props.since }}</Badge>
    </div>
    <div class="panel-card__body">
      <div class="panel-card__title">
        <h2>{{ props.name }}</h2>
        <span v-if="props.ip" class="panel-card__ip">{{ props.ip }}</span>
      </div>
      <div class="panel-card__state"><Dot :tone="TONES[props.status]" /> {{ props.state }}</div>
      <div class="panel-card__stats">
        <div>
          <div class="k">Battery</div>
          <div class="v">{{ props.batteryText }}</div>
          <Bar v-if="props.battery != null" class="panel-card__bar" :value="props.battery" height="10px" />
        </div>
        <div>
          <div class="k">Next update</div>
          <div class="v">{{ props.nextAt }}</div>
          <div v-if="props.nextWhat" class="s">{{ props.nextWhat }}</div>
        </div>
      </div>
      <div class="panel-card__actions">
        <Button variant="primary" size="sm" icon="upload" :disabled="props.busy" @click="$emit('upload')">Upload image</Button>
        <a class="panel-card__link" :href="props.href">Open panel →</a>
      </div>
    </div>
  </article>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

// Actions stay clickable over the card's link overlay.
.panel-card__actions > .btn {
  position: relative;
  z-index: 2;
}

.panel-card {
  position: relative; // the link's overlay covers the card
  display: flex;
  flex-direction: column;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  transition:
    transform 0.08s,
    box-shadow 0.08s;

  &:hover {
    transform: translate(-2px, -2px);
    box-shadow: ($shadow + 2px) ($shadow + 2px) 0 var(--ink);
  }

  &:focus-within:has(.panel-card__link:focus-visible) {
    outline: $border solid var(--accent);
    outline-offset: 3px;
  }
}

// The wall: the same 16:9 in every card, a faint dot grid on the header
// colour; only a rule toward the body (the card's border frames the rest).
.panel-card__stage {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  // Wider at the sides: a 16:9 screen then fits inside a 16:9 wall.
  padding: $space-3 $space-5;
  box-sizing: border-box;
  overflow: hidden;
  background-color: var(--head-bg);
  background-image: radial-gradient(var(--line) 1px, transparent 1px);
  background-size: 12px 12px;
  border-bottom: $border solid var(--ink);
}

// The panel itself: its own shape, the whole picture, hung with a hard shadow.
.panel-card__screen {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: var(--thumb-a);
  border: $border-thin solid var(--ink);
  box-shadow: $space-1 $space-1 0 var(--ink);
  box-sizing: border-box;
  overflow: hidden;

  &--portrait {
    width: auto;
    height: 100%;
    aspect-ratio: 9 / 16;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover; // the preview is the screen's shape already
  }
}

.panel-card__body {
  display: flex;
  flex-direction: column;
  flex: 1;
  padding: $space-4;
}

.panel-card__title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $space-2;

  h2 {
    margin: 0;
    font-size: $fs-title;
    font-weight: 900;
    letter-spacing: -0.02em;
    text-transform: uppercase;
  }
}

.panel-card__ip {
  font-size: $fs-micro;
  font-weight: 900;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.panel-card__state {
  display: flex;
  align-items: center;
  gap: $space-2;
  margin-top: $space-2;
  font-size: $fs-body;
  font-weight: 800;
}

.panel-card__stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: $space-4;
  margin-top: $space-3;
  padding-top: $space-3;
  border-top: $border solid var(--ink);

  .k {
    font-size: $fs-micro;
    font-weight: 900;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .v {
    margin-top: $space-1;
    font-size: $fs-emphasis;
    font-weight: 900;
  }

  .s {
    margin-top: 2px;
    font-size: $fs-body;
    font-weight: 700;
    color: var(--muted);
  }
}

.panel-card__bar {
  margin-top: $space-2;
}

.panel-card__actions {
  display: flex;
  align-items: center;
  gap: $space-3;
  margin-top: auto;
  padding-top: $space-4;
}

.panel-card__link {
  margin-left: auto;
  outline: none; // the card shows the focus

  // The whole card is the link: its overlay covers the card, under the buttons.
  &::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
  }
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink);
  text-decoration: none;
  border-bottom: $border-thin solid var(--ink);
}
</style>
