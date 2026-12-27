<script setup lang="ts">
import { computed } from 'vue'
import type { RenderOptionInfo, RenderOptions } from '../../../api'
import { applies, effectiveValue, valueAt, withValue } from '../../../render-options'
import { useStore } from '../../../store'
import Details from '../Details.vue'
import Note from '../Note.vue'
import Fieldset from './Fieldset.vue'
import RenderOptionInput from './RenderOptionInput.vue'

/*
 * The render options of one level. Built from what the server says they are
 * (GET /api/render-options, in the store): the main ones in the fieldset, the advanced ones
 * behind "Advanced" (closed); one field per row, full width, those for the API only not at all. The model holds only
 * what is set here; an empty field falls back to what is below (`below`) or
 * the default. `footers` puts a line under an option, by its key (e.g. the
 * lift a lux value gives). `note` says under the legend what these values
 * stand over. With `belowUnknown` (a shared playlist's picture, of no panel in
 * particular) the fields name no inherited value: there is no telling it.
 */

const values = defineModel<RenderOptions>({ required: true })
const props = withDefaults(
  defineProps<{ level: 'panel' | 'entry'; legend?: string; below?: RenderOptions[]; belowUnknown?: boolean; note?: string; footers?: Record<string, string>; disabled?: boolean }>(),
  { legend: 'Rendering', below: () => [], footers: () => ({}) },
)

const all = useStore().renderOptions
const layers = computed(() => [...props.below, values.value])
const ofUi = (ui: RenderOptionInfo['ui']) =>
  computed(() => all.value.filter((o) => o.ui === ui && o.levels.includes(props.level) && applies(o, all.value, layers.value)))
const main = ofUi('main')
const advanced = ofUi('advanced')

/** What a field with nothing set here falls back to, in a word. */
const unset = computed(() => (props.belowUnknown ? 'unknown' : props.level === 'panel' ? 'default' : 'inherit'))

const set = (o: RenderOptionInfo, value: unknown) => (values.value = withValue(values.value, o.key, value))
</script>

<template>
  <Fieldset v-if="main.length || advanced.length" :legend="legend">
    <Note v-if="note" class="note">{{ note }}</Note>
    <div v-if="main.length" class="options">
      <RenderOptionInput
        v-for="o in main"
        :key="o.key"
        :option="o"
        :value="valueAt(values, o.key)"
        :inherited="effectiveValue(o, below)"
        :unset="unset"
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
          :unset="unset"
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

// The fieldset's gap spaces it.
.note {
  margin: 0;
  font-size: $fs-micro;
}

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
