<script setup lang="ts">
import { computed } from 'vue'
import type { RenderOptionInfo } from '../../../api'
import NumberField from './NumberField.vue'
import SelectField from './SelectField.vue'

/*
 * One render option's field, by its input (render/describe.ts): a choice and
 * a toggle a select, a number a number field. `value` is what is set at this
 * level (undefined: nothing, `inherited` applies, the placeholder); an emptied
 * number sets nothing. The brutalist RenderOptionField.
 */

const props = defineProps<{ option: RenderOptionInfo; value: unknown; inherited: unknown; footer?: string; disabled?: boolean }>()
const emit = defineEmits<{ set: [value: unknown] }>()

/** Only in the panel's copy: seen in the previews with "Show raw". */
const raw = computed(() => !props.option.targets.includes('view'))
const title = computed(() =>
  [props.option.description ?? props.option.label, raw.value ? 'Only in the panel\'s copy: tick "Show raw" to see it in the previews.' : '']
    .filter(Boolean)
    .join('\n'),
)
const shown = computed(() => props.value ?? props.inherited)
const placeholder = computed(() => (props.inherited === null || props.inherited === undefined ? 'not set' : String(props.inherited)))

const choices = computed(() => {
  const input = props.option.input
  if (input.kind === 'choice') return input.values.map((v) => ({ value: v, label: input.labels[v] ?? v }))
  return [
    { value: 'true', label: 'On' },
    { value: 'false', label: 'Off' },
  ]
})
</script>

<template>
  <NumberField
    v-if="option.input.kind === 'number'"
    :label="option.label"
    :title="title"
    :unit="option.unit ?? undefined"
    :raw="raw"
    :footer="footer"
    :model-value="value as number | undefined"
    :placeholder="placeholder"
    :min="option.input.min ?? undefined"
    :max="option.input.max ?? undefined"
    :step="option.input.integer ? 1 : 'any'"
    :disabled="disabled"
    @update:model-value="emit('set', $event)"
  />
  <SelectField
    v-else
    :label="option.label"
    :title="title"
    :raw="raw"
    :footer="footer"
    :options="choices"
    :model-value="String(shown ?? (option.input.kind === 'toggle' ? false : ''))"
    :disabled="disabled"
    @update:model-value="emit('set', option.input.kind === 'toggle' ? $event === 'true' : $event)"
  />
</template>
