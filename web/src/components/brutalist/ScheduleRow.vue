<script setup lang="ts">
interface Props {
  time: string
  timeSub: string
  title: string
  meta: string
  chip?: 'next' | 'scheduled' | 'daily'
  thumb?: string
  thumbAlt?: string
}

const props = withDefaults(defineProps<Props>(), { chip: 'scheduled' })
</script>

<template>
  <div class="sched-row" :class="{ 'sched-row--next': props.chip === 'next' }">
    <div class="sched-row__time">
      {{ props.time }}<small>{{ props.timeSub }}</small>
    </div>
    <span v-if="props.thumb" class="sched-row__thumb">
      <img :src="props.thumb" :alt="props.thumbAlt ?? props.title" />
    </span>
    <span v-else class="sched-row__thumb" style="background: var(--thumb-b)"></span>
    <span class="sched-row__name">
      {{ props.title }}<small>{{ props.meta }}</small>
    </span>
    <span class="sched-row__chip">{{ props.chip }}</span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.sched-row {
  display: grid;
  grid-template-columns: 92px 60px 1fr auto;
  gap: $space-4;
  align-items: center;
  padding: $space-2 $space-5;
  border-bottom: $border solid var(--line);

  &:last-child {
    border-bottom: 0;
  }

  &--next {
    background: var(--accent);
    color: var(--accent-ink);
  }
}


.sched-row__time {
  font-size: $fs-title;
  font-weight: 900;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;

  small {
    display: block;
    font-size: $fs-micro;
    font-weight: 900;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--muted);
  }
}

.sched-row--next .sched-row__time small,
.sched-row--next .sched-row__name small {
  color: var(--accent-soft);
}

.sched-row__thumb {
  width: 60px;
  height: 68px;
  overflow: hidden;
  border: $border solid var(--ink);
  background: var(--thumb-a);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
}

.sched-row__name {
  font-size: $fs-emphasis;
  font-weight: 900;
  letter-spacing: -0.01em;

  small {
    display: block;
    margin-top: 1px;
    font-size: $fs-body;
    font-weight: 800;
    color: var(--muted);
  }
}

.sched-row__chip {
  border: $border solid var(--ink);
  background: var(--card);
  color: var(--ink);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}
</style>