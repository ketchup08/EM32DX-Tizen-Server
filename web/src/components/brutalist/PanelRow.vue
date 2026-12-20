<script setup lang="ts">
interface Props {
  name: string
  status: 'awake' | 'asleep' | 'late'
  battery: string
  next?: string
  active?: boolean
}

const props = withDefaults(defineProps<Props>(), { active: false })
</script>

<template>
  <div class="panel-row" :class="{ 'panel-row--active': props.active }">
    <span class="led" :class="`led--${props.status}`"></span>
    <div>
      <div class="panel-row__name">{{ props.name }}</div>
      <div class="panel-row__status">
        {{ props.status === 'late' ? 'check-in late' : props.status }}{{ props.next ? ` · ${props.next}` : '' }}
      </div>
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
  // Rows sit on the dark sidebar, so the text is light, not the default ink.
  color: var(--side-ink);

  &--active {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--side-bg);

    .panel-row__status {
      color: var(--accent-soft);
    }
  }
}

.led {
  width: 9px;
  height: 9px;
  background: #35d07f;
  border: $border-thin solid var(--side-bg);

  &--asleep {
    background: #d8a13c;
  }

  &--late {
    background: #ef6a5e;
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