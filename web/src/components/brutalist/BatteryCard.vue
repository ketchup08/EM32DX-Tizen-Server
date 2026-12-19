<script setup lang="ts">
import { computed } from 'vue'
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
  note: string
}

const props = defineProps<Props>()
const barWidth = computed(() => Math.min(100, Math.max(0, props.value)))
</script>

<template>
  <section class="batt">
    <div class="batt__lbl"><Icon name="battery" />Battery prediction</div>
    <div class="batt__big">{{ props.value }}<small>%</small></div>
    <div class="batt__days">{{ props.days }}</div>
    <div class="batt__bar"><span :style="{ width: barWidth + '%' }"></span></div>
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
            <span class="tag" :class="`tag--${row.confidence}`">{{ row.confidence }}</span>
          </td>
        </tr>
      </tbody>
    </table>
    <Note>{{ props.note }}</Note>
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

  // The note stays readable on the battery block: batt ink over batt bg.
  .note {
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
  height: 16px;
  margin-top: $space-3;
  border: $border-thin solid var(--batt-ink);
  background: var(--bar-track);

  > span {
    display: block;
    height: 100%;
    background: var(--bar-fill);
  }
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

.tag {
  display: inline-block;
  border: $border-thin solid var(--batt-ink);
  padding: $space-1 $space-2;
  font-size: $fs-micro;
  font-weight: 900;
  text-transform: uppercase;

  &--meas {
    background: var(--batt-ink);
    color: var(--batt-bg);
  }

  &--part {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent-ink);
  }

  &--ass {
    background: transparent;
    border-style: dashed;
  }
}
</style>
