<script setup lang="ts">
import Chip from './Chip.vue'
import ImageBox from './ImageBox.vue'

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
    <ImageBox
      :src="props.thumb"
      :alt="props.thumbAlt ?? props.title"
      width="60px"
      height="68px"
      :bg="props.thumb ? 'var(--thumb-a)' : 'var(--thumb-b)'"
    />
    <span class="sched-row__name">
      {{ props.title }}<small>{{ props.meta }}</small>
    </span>
    <!-- In the "next" row the chip takes the accent fill, or the row's highlight stops short of its right edge. -->
    <Chip
      :bg="props.chip === 'next' ? 'var(--accent)' : undefined"
      :ink="props.chip === 'next' ? 'var(--accent-ink)' : undefined"
    >{{ props.chip }}</Chip>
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
</style>
