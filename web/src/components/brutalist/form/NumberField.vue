<script setup lang="ts">
import { computed } from 'vue'
import Field from './Field.vue'

/*
 * A number. Edits with v-model, where an emptied field is undefined (not
 * set: the placeholder says what applies then); `value` only shows a fixed
 * number.
 */

interface Props {
  label: string
  footer?: string
  // Shown after the label, e.g. "Fill crop (%)".
  unit?: string
  // Options that only affect the panel's own copy get the raw mark.
  raw?: boolean
  /** A fixed value, for display; use v-model to edit. */
  value?: number | string
  placeholder?: string
  min?: number
  max?: number
  step?: string | number
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), { step: 'any' })
const model = defineModel<number | undefined>()
const labelText = computed(() => (props.unit ? `${props.label} (${props.unit})` : props.label))

function typed(text: string) {
  model.value = text.trim() === '' ? undefined : Number(text)
}
</script>

<template>
  <Field :label="labelText" :footer="props.footer" :raw="props.raw">
    <input
      type="number"
      :value="model ?? props.value ?? ''"
      :placeholder="props.placeholder"
      :min="props.min"
      :max="props.max"
      :step="props.step"
      :disabled="props.disabled"
      @input="typed(($event.target as HTMLInputElement).value)"
    />
  </Field>
</template>
