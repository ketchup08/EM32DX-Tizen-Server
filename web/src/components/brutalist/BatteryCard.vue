<script setup lang="ts">
import Bar from './Bar.vue'
import Chip from './Chip.vue'
import Icon from './Icon.vue'
import Note from './Note.vue'

interface Row {
  label: string
  perDay: string
  cost: string
  confidence: 'measured' | 'partly' | 'assumed'
}

interface Props {
  value: number
  days: string
  rows: Row[]
  note?: string
}

const props = defineProps<Props>()
/** Further notes under the table (Note components), after `note`. */
defineSlots<{ default?: unknown }>()

// The confidence tag colours, on the battery block's own ink.
const TAG: Record<Row['confidence'], { bg: string; ink: string; border: string }> = {
  measured: { bg: 'var(--batt-ink)', ink: 'var(--batt-bg)', border: 'var(--batt-ink)' },
  partly: { bg: 'var(--accent)', ink: 'var(--accent-ink)', border: 'var(--accent-ink)' },
  assumed: { bg: 'transparent', ink: 'inherit', border: 'var(--batt-ink)' },
}
</script>

<template>
  <section class="batt">
    <div class="batt__lbl"><Icon name="battery" />Battery prediction</div>
    <div class="batt__big">{{ props.value }}<small>%</small></div>
    <div class="batt__days">{{ props.days }}</div>
    <Bar class="batt__bar" :value="props.value" border="var(--batt-ink)" />
    <table class="batt__table">
      <thead>
        <tr>
          <th>Line</th>
          <th>Per day</th>
          <th>Cost</th>
          <th>Known</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in props.rows" :key="row.label">
          <td>{{ row.label }}</td>
          <td>{{ row.perDay }}</td>
          <td>{{ row.cost }}</td>
          <td>
            <Chip
              thin
              :bg="TAG[row.confidence].bg"
              :ink="TAG[row.confidence].ink"
              :border="TAG[row.confidence].border"
              :dashed="row.confidence === 'assumed'"
            >{{ row.confidence }}</Chip>
          </td>
        </tr>
      </tbody>
    </table>
    <Note v-if="props.note">{{ props.note }}</Note>
    <slot />
  </section>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.batt {
  background: var(--batt-bg);
  color: var(--batt-ink);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
  padding: $space-4;

  // The notes stay readable on the battery block: batt ink over batt bg.
  :deep(.note) {
    color: var(--batt-ink);
    opacity: 0.85;
  }
}

.batt__lbl {
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.batt__big {
  margin-top: $space-1;
  font-size: $fs-hero;
  font-weight: 900;
  letter-spacing: -0.05em;
  line-height: 1;

  small {
    font-size: $fs-title;
  }
}

.batt__days {
  margin-top: $space-2;
  font-size: $fs-body;
  font-weight: 800;
}

.batt__bar {
  margin-top: $space-3;
}

.batt__table {
  width: 100%;
  margin-top: $space-4;
  border-collapse: collapse;
  font-size: $fs-body;

  th,
  td {
    padding: $space-1 0;
    border-bottom: $border solid var(--batt-line);
    text-align: left;
  }

  th {
    font-size: $fs-micro;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  td:last-child,
  th:last-child {
    text-align: right;
  }
}
</style>
