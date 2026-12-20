<script setup lang="ts">
import { computed } from 'vue'
import Field from './Field.vue'

/*
 * A choice. The options are plain texts, or values with their label (and
 * shown but not offered when `disabled`). Edits with v-model; `value` only
 * shows a fixed choice.
 */

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface Props {
  label: string
  footer?: string
  options: (string | SelectOption)[]
  /** A fixed value, for display; use v-model to edit. */
  value?: string
  /** Shown, not chosen, while nothing is: e.g. "not read yet". */
  placeholder?: string
  disabled?: boolean
  raw?: boolean
}

const props = defineProps<Props>()
const model = defineModel<string>()

const choices = computed(() => props.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)))
const chosen = computed(() => model.value ?? props.value ?? '')
</script>

<template>
  <Field :label="props.label" :footer="props.footer" :raw="props.raw">
    <select :value="chosen" :disabled="props.disabled" @change="model = ($event.target as HTMLSelectElement).value">
      <option v-if="props.placeholder && chosen === ''" value="" disabled>{{ props.placeholder }}</option>
      <option v-for="o in choices" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</option>
    </select>
  </Field>
</template>
