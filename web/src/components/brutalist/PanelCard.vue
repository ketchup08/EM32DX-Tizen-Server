<script setup lang="ts">
import Button from './Button.vue'
import Dot from './Dot.vue'
import ImageBox from './ImageBox.vue'

interface Props {
  name: string
  ip?: string
  status: 'awake' | 'asleep' | 'late'
  state: string
  image: string
  imageAlt: string
  // Overlay caption on the current image, e.g. "On screen since 16:05 · …".
  since: string
  battery: number
  batteryText: string
  nextAt: string
  nextWhat: string
}

const props = defineProps<Props>()

const TONES = { awake: 'ok', asleep: 'warn', late: 'bad' } as const
const BADGES = { awake: 'Awake', asleep: 'Asleep', late: 'Check-in late' } as const
</script>

<template>
  <article class="panel-card">
    <ImageBox :src="props.image" :alt="props.imageAlt">
      <span class="panel-card__badge"><Dot :tone="TONES[props.status]" :size="8" /> {{ BADGES[props.status] }}</span>
      <span class="panel-card__since">{{ props.since }}</span>
    </ImageBox>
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
          <div class="panel-card__bar"><span :style="{ width: Math.min(100, Math.max(0, props.battery)) + '%' }"></span></div>
        </div>
        <div>
          <div class="k">Next update</div>
          <div class="v">{{ props.nextAt }}</div>
          <div class="s">{{ props.nextWhat }}</div>
        </div>
      </div>
      <div class="panel-card__actions">
        <Button variant="primary" size="sm">Upload image</Button>
        <a class="panel-card__link" href="#">Open panel →</a>
      </div>
    </div>
  </article>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.panel-card {
  display: flex;
  flex-direction: column;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
}

.panel-card__badge {
  position: absolute;
  top: $space-2;
  left: $space-2;
  display: inline-flex;
  align-items: center;
  gap: $space-1;
  background: var(--ink);
  color: var(--paper);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.panel-card__since {
  position: absolute;
  left: $space-2;
  bottom: $space-2;
  background: var(--ink);
  color: var(--paper);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 700;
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
  height: 10px;
  margin-top: $space-2;
  border: $border-thin solid var(--ink);
  background: var(--bar-track);

  > span {
    display: block;
    height: 100%;
    background: var(--bar-fill);
  }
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
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink);
  text-decoration: none;
  border-bottom: $border-thin solid var(--ink);
}
</style>
