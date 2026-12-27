<script setup lang="ts">
import Badge from './Badge.vue'
import Bar from './Bar.vue'
import UploadButton from './UploadButton.vue'
import PanelScreen from './PanelScreen.vue'
import StatusLed from './StatusLed.vue'
import NastepneMenu from './NastepneMenu.vue'
import type { FrameCardModel } from '../../frame-card'

/**
 * One frame, in the same card on HomeView and on the panel page's header: the
 * frame's name, the picture it shows, the work's card (the picture's title),
 * its status/battery/next update, and the Następne control (with its menu). The
 * frame is identified by its user-given name, and every call the menu makes
 * uses that name. Upload/install/open are the card's page actions; the model
 * itself is the five things above.
 */
const props = defineProps<{ frame: FrameCardModel }>()
defineEmits<{ upload: []; install: []; changed: [] }>()
</script>

<template>
  <article class="panel-card">
    <PanelScreen class="panel-card__stage" :portrait="frame.portrait">
      <img v-if="frame.image" :src="frame.image" loading="lazy" :alt="frame.imageAlt ?? ''" />
      <template #overlay>
        <Badge><StatusLed :kind="frame.kind" :size="8" /> {{ frame.label }}</Badge>
        <Badge v-if="frame.since" at="bottom" :loud="false">{{ frame.since }}</Badge>
      </template>
    </PanelScreen>
    <div class="panel-card__body">
      <div class="panel-card__work">
        <span class="panel-card__work-k">Work</span>
        <span class="panel-card__work-v">{{ frame.title || 'No title' }}</span>
        <span v-if="frame.pending" class="panel-card__pending">Pending: {{ frame.pending }}</span>
      </div>
      <div class="panel-card__title">
        <h2>{{ frame.name }}</h2>
        <span v-if="frame.ip" class="panel-card__ip">{{ frame.ip }}</span>
      </div>
      <div class="panel-card__state"><StatusLed :kind="frame.kind" /> {{ frame.detail }}</div>
      <div class="panel-card__stats">
        <div>
          <div class="k">Battery</div>
          <div class="v">{{ frame.batteryText }}</div>
          <Bar v-if="frame.battery != null" class="panel-card__bar" :value="frame.battery" height="10px" />
        </div>
        <div>
          <div class="k">Next update</div>
          <div class="v">{{ frame.nextAt }}</div>
          <div v-if="frame.nextWhat" class="s">{{ frame.nextWhat }}</div>
        </div>
      </div>
      <div class="panel-card__actions">
        <NastepneMenu :name="frame.name" :busy="frame.busy" @changed="$emit('changed')" />
        <template v-if="frame.showActions !== false">
          <span class="panel-card__spacer" />
          <UploadButton size="sm" :installed="frame.installed ?? true" :disabled="frame.busy" @upload="$emit('upload')" @install="$emit('install')" />
          <a v-if="frame.href" class="panel-card__link" :href="frame.href">Open panel →</a>
        </template>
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
  border-top-color: #fff; // lit from above: a bright edge against the page and the stage
  box-shadow:
    inset 0 2px 0 rgba(255, 255, 255, 0.9), // the lit edge, inside the card
    $shadow $shadow 0 var(--ink);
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

// The card's border frames the wall: only a rule toward the body.
// The picture keeps its size: the stage is never stretched or capped, and the
// text area below adapts (the card grows) instead of squeezing it.
.panel-card__stage {
  flex: 0 0 auto;
  max-height: none;
  // The shadow side of the lit edge: a dark line right under the bright top border.
  border-top: 1px solid var(--ink);
  border-bottom: $border solid var(--ink);
}

.panel-card__body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  // Less room under the picture: the gap starts a step smaller.
  padding: $space-3 $space-4 $space-4;
}

// The work's card: the picture's title, with any waiting picture beside it.
.panel-card__work {
  display: flex;
  align-items: baseline;
  gap: $space-2;
  min-width: 0;
  padding-bottom: $space-2;
  margin-bottom: $space-2;
  border-bottom: $border-thin solid var(--ink);
}

.panel-card__work-k {
  flex: none;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.panel-card__work-v {
  min-width: 0;
  overflow: hidden;
  font-size: $fs-emphasis;
  font-weight: 900;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-card__pending {
  flex: none;
  margin-left: auto;
  overflow: hidden;
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
  text-overflow: ellipsis;
  white-space: nowrap;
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

// Pushes the page actions (upload/install, open) to the right, after the Następne control.
.panel-card__spacer {
  margin-left: auto;
}

.panel-card__link {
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