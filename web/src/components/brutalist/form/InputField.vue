<script setup lang="ts">
import Field from './Field.vue'

interface Props {
  label: string
  footer?: string
  type?: 'text' | 'password' | 'time'
  /** A fixed value, for display; use v-model to edit. */
  value?: string
  placeholder?: string
  disabled?: boolean
  required?: boolean
  autocomplete?: string
  maxlength?: number
  title?: string
}

const props = withDefaults(defineProps<Props>(), { type: 'text' })
const model = defineModel<string>()
</script>

<template>
  <Field :label="props.label" :footer="props.footer" :title="props.title">
    <input
      :type="props.type"
      :value="model ?? props.value"
      :placeholder="props.placeholder"
      :disabled="props.disabled"
      :required="props.required"
      :autocomplete="props.autocomplete"
      :maxlength="props.maxlength"
      @input="model = ($event.target as HTMLInputElement).value"
    />
  </Field>
</template>
