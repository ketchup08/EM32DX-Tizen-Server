<script setup lang="ts">
import { computed } from 'vue'
import type { RenderOptionInfo, RenderOptions } from '../../../api'
import { applies, effectiveValue, useRenderOptions, valueAt, withValue } from '../../../render-options'
import Details from '../Details.vue'
import Fieldset from './Fieldset.vue'
import RenderOptionInput from './RenderOptionInput.vue'

/*
 * The render options of one level, in the brutalist form (the brutalist
 * RenderOptionsForm). Built from what the server says they are
 * (GET /api/render-options): the main ones in the fieldset, the advanced ones
 * behind "Advanced" (closed); one field per row, full width, those for the API only not at all. The model holds only
 * what is set here; an empty field falls back to what is below (`below`) or
 * the default. `footers` puts a line under an option, by its key (e.g. the
 * lift a lux value gives).
 */

const values = defineModel<RenderOptions>({ required: true })
const props = withDefaults(
  defineProps<{ level: 'panel' | 'entry'; legend?: string; below?: RenderOptions[]; footers?: Record<string, string>; disabled?: boolean }>(),
  { legend: 'Rendering', below: () => [], footers: () => ({}) },
)

const all = useRenderOptions()
const layers = computed(() => [...props.below, values.value])
const ofUi = (ui: RenderOptionInfo['ui']) =>
  computed(() => all.value.filter((o) => o.ui === ui && o.levels.includes(props.level) && applies(o, all.value, layers.value)))
const main = ofUi('main')
const advanced = ofUi('advanced')

const set = (o: RenderOptionInfo, value: unknown) => (values.value = withValue(values.value, o.key, value))
</script>

<template>
  <Fieldset v-if="main.length || advanced.length" :legend="legend">
    <div v-if="main.length" class="options">
      <RenderOptionInput
        v-for="o in main"
        :key="o.key"
        :option="o"
        :value="valueAt(values, o.key)"
        :inherited="effectiveValue(o, below)"
        :footer="footers[o.key]"
        :disabled="disabled"
        @set="set(o, $event)"
      />
    </div>
    <Details v-if="advanced.length" summary="Advanced">
      <div class="options">
        <RenderOptionInput
          v-for="o in advanced"
          :key="o.key"
          :option="o"
          :value="valueAt(values, o.key)"
          :inherited="effectiveValue(o, below)"
          :footer="footers[o.key]"
          :disabled="disabled"
          @set="set(o, $event)"
        />
      </div>
    </Details>
  </Fieldset>
</template>

<style lang="scss" scoped>
@use '../../../styles/brutalist/_variables' as *;

.options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: $space-3;
}

// Every field the fieldset's full width.
.options :deep(input),
.options :deep(select) {
  width: 100%;
  box-sizing: border-box;
}
</style>
