<script setup lang="ts">
import Button from './Button.vue'
import Icon from './Icon.vue'
import PanelRow from './PanelRow.vue'

defineProps<{ active?: string }>()
defineSlots<{ panels?: unknown; footer?: unknown }>()
</script>

<template>
  <!-- The app rail: nav straight in (no header), the panels, and a footer. -->
  <aside class="sidebar">
    <nav class="sidebar__nav">
      <a href="#" :class="{ 'is-on': (active ?? 'home') === 'home' }"><Icon name="home" :size="15" />Home</a>
      <a href="#"><Icon name="shield" :size="15" />Certificates</a>
      <a href="#"><Icon name="code" :size="15" />API</a>
    </nav>

    <div class="sidebar__label">Your Panels</div>

    <slot name="panels">
      <PanelRow name="Living room" status="awake" battery="72%" next="18:40" />
      <PanelRow name="Kitchen" status="asleep" battery="41%" />
      <PanelRow name="Hallway" status="late" battery="58%" />
    </slot>

    <Button class="sidebar__add" size="sm" dashed>+ Add panel</Button>

    <div class="sidebar__foot">
      <slot name="footer">
        <a class="sidebar__gh" href="#" aria-label="GitHub"><Icon name="github" :size="18" /></a>
      </slot>
    </div>
  </aside>
</template>

<style lang="scss" scoped>
/* The rail from the brutalist north mock: dark, 272px, no header. */
.sidebar {
  width: 272px;
  flex: 0 0 272px;
  box-sizing: border-box;
  background: #182129;
  color: #dfe6ea;
  display: flex;
  flex-direction: column;
  padding: 18px 14px;
}

.sidebar__nav {
  display: grid;
  gap: 6px;
  margin: 16px 0 22px;
}

.sidebar__nav a {
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 10px 11px;
  color: #dfe6ea;
  text-decoration: none;
  font-size: 12.5px;
  font-weight: 900;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  border: 3px solid transparent;

  &:hover:not(.is-on) {
    border-color: #dfe6ea;
  }

  &.is-on {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: #182129;
  }
}

.sidebar__label {
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #8fa0aa;
  padding: 0 10px 8px;
}

/* On the dark rail the button's default ink border and muted text would
   disappear, so it gets a light dashed outline and air below it. */
.sidebar .sidebar__add {
  margin: 14px 10px 16px;
  color: #dfe6ea;
  border-color: rgba(223, 230, 234, 0.55);
}

.sidebar__foot {
  margin-top: auto;
  padding: 14px 10px 0;
  border-top: 3px solid rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  gap: 10px;
}

.sidebar__gh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #dfe6ea;

  &:hover {
    border-color: #dfe6ea;
  }
}
</style>
