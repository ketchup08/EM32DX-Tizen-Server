<script setup lang="ts">
import Button from './Button.vue'
import Chip from './Chip.vue'
import ImageBox from './ImageBox.vue'

interface Props {
  time: string
  timeSub: string
  chip: string
  thumb?: string
  thumbAlt?: string
  /** Shows the row's edit buttons (pencil + remove). */
  editable?: boolean
}

const props = withDefaults(defineProps<Props>(), { chip: 'scheduled', editable: false })
const emit = defineEmits<{ edit: []; remove: [] }>()
</script>

<template>
  <!-- The scheduler editor's row, as a display row: image | type chip | time,
       full-bleed and ruled; the "next" row is highlighted across its full
       width — the chip itself never carries the highlight. With `editable`
       the row gains the pencil/remove actions of the editor. -->
  <div
    class="sched-row"
    :class="{
      'sched-row--next': props.chip === 'next',
      'sched-row--editable': props.editable,
    }"
  >
    <span class="sched-row__img">
      <ImageBox
        :src="props.thumb"
        :alt="props.thumbAlt ?? props.chip"
        width="120px"
        height="68px"
        :bg="props.thumb ? 'var(--thumb-a)' : 'var(--thumb-b)'"
      />
    </span>
    <span class="sched-row__type">
      <Chip>{{ props.chip }}</Chip>
    </span>
    <span class="sched-row__when">
      <span class="sched-row__time">
        {{ props.time }}<small>{{ props.timeSub }}</small>
      </span>
    </span>
    <span v-if="props.editable" class="sched-row__acts">
      <Button size="sm" icon="pencil" title="Edit" @click="emit('edit')" />
      <Button size="sm" icon="x" title="Remove" @click="emit('remove')" />
    </span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.sched-row {
  display: grid;
  grid-template-columns: 120px 96px minmax(0, 1fr);
  gap: $space-4;
  align-items: center;
  padding: $space-2 $space-5;
  border-bottom: $border solid var(--line);

  &:last-child {
    border-bottom: 0;
  }

  // Editable rows add the actions column.
  &--editable {
    grid-template-columns: 120px 96px minmax(0, 1fr) auto;
  }
}

.sched-row--next {
  background: var(--accent);
  color: var(--accent-ink);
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

.sched-row--next .sched-row__time small {
  color: var(--accent-soft);
}

.sched-row__acts {
  display: flex;
  gap: $space-1;
  justify-self: end;
}
</style>
