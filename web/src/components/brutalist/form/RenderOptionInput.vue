<script setup lang="ts">
import { computed } from 'vue'
import type { RenderOptionInfo } from '../../../api'
import InputField from './InputField.vue'
import NumberField from './NumberField.vue'
import SelectField from './SelectField.vue'

/*
 * One render option's field, by its input (render/describe.ts): a choice and
 * a toggle a select, a number a number field, a text a text field. `value` is what is set at this
 * level (undefined: nothing, `inherited` applies, the placeholder); an emptied
 * number or text sets nothing, as does a select's first choice, which names
 * what applies then. `unset`: whether that is the default, a value inherited
 * from the levels below, or one not known here.
 */

const props = defineProps<{ option: RenderOptionInfo; value: unknown; inherited: unknown; unset: 'default' | 'inherit' | 'unknown'; footer?: string; disabled?: boolean }>()
const emit = defineEmits<{ set: [value: unknown] }>()

/** Only in the panel's copy: seen in the previews with "Show raw". */
const raw = computed(() => !props.option.targets.includes('view'))
const title = computed(() =>
  [props.option.description ?? props.option.label, raw.value ? 'Only in the panel\'s copy: "Show raw" in the Details card shows it in the previews.' : '']
    .filter(Boolean)
    .join('\n'),
)
const placeholder = computed(() => (props.unset === 'unknown' ? 'inherited' : props.inherited === null || props.inherited === undefined || props.inherited === '' ? 'not set' : String(props.inherited)))

const values = computed(() => {
  const input = props.option.input
  if (input.kind === 'choice') return input.values.map((v) => ({ value: v, label: input.labels[v] ?? v }))
  return [
    { value: 'true', label: 'On' },
    { value: 'false', label: 'Off' },
  ]
})
const choices = computed(() => {
  const below = values.value.find((v) => v.value === String(props.inherited))?.label
  const word = props.unset === 'default' ? 'Default' : 'Inherited'
  return [{ value: '', label: below && props.unset !== 'unknown' ? `${word} (${below})` : word }, ...values.value]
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
  <InputField
    v-else-if="option.input.kind === 'text'"
    :label="option.label"
    :title="title"
    :footer="footer"
    :model-value="(value as string | undefined) ?? ''"
    :placeholder="placeholder"
    :maxlength="option.input.max ?? undefined"
    :disabled="disabled"
    @update:model-value="emit('set', $event || undefined)"
  />
  <SelectField
    v-else
    :label="option.label"
    :title="title"
    :raw="raw"
    :footer="footer"
    :options="choices"
    :model-value="String(value ?? '')"
    :disabled="disabled"
    @update:model-value="emit('set', !$event ? undefined : option.input.kind === 'toggle' ? $event === 'true' : $event)"
  />
</template>
