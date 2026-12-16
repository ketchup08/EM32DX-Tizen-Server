<script setup lang="ts">
import { computed } from 'vue'
import type { RenderOptionInfo, RenderOptions } from '../api'
import { applies, effectiveValue, useRenderOptions, valueAt, withValue } from '../render-options'
import RenderOptionField from './RenderOptionField.vue'

/*
 * The render options of one level (an entry's: how its picture is shown; the
 * panel's: its room, its look), built from what the server says they are
 * (GET /api/render-options): the main ones inline, the advanced ones behind
 * "Advanced"; those for the API only not at all. The model holds only what
 * is set here; an empty field falls back to what is below (`below`: the
 * panel's options, under an entry's) or the default, its placeholder.
 */

const values = defineModel<RenderOptions>({ required: true })
const props = withDefaults(defineProps<{ level: 'panel' | 'entry'; below?: RenderOptions[]; labels?: boolean; disabled?: boolean }>(), {
  below: () => [],
  labels: false,
})

const all = useRenderOptions()
const layers = computed(() => [...props.below, values.value])
const ofUi = (ui: RenderOptionInfo['ui']) =>
  computed(() => all.value.filter((o) => o.ui === ui && o.levels.includes(props.level) && applies(o, all.value, layers.value)))
const main = ofUi('main')
const advanced = ofUi('advanced')

const set = (o: RenderOptionInfo, value: unknown) => (values.value = withValue(values.value, o.key, value))
</script>

<template>
  <RenderOptionField
    v-for="o in main"
    :key="o.key"
    :option="o"
    :value="valueAt(values, o.key)"
    :inherited="effectiveValue(o, below)"
    :show-label="labels"
    :disabled="disabled"
    @set="set(o, $event)"
  />
  <details v-if="advanced.length" class="advanced" :open="advanced.some((o) => valueAt(values, o.key) !== undefined)">
    <summary>Advanced</summary>
    <span class="fields">
      <RenderOptionField
        v-for="o in advanced"
        :key="o.key"
        :option="o"
        :value="valueAt(values, o.key)"
        :inherited="effectiveValue(o, below)"
        show-label
        :disabled="disabled"
        @set="set(o, $event)"
      />
    </span>
  </details>
</template>

<style scoped>
.advanced {
  flex-basis: 100%;
}
.advanced summary {
  cursor: pointer;
  font-size: 0.85em;
  color: #555;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem 0.8rem;
  margin-top: 0.3rem;
}
</style>
