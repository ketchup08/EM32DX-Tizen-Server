<script setup lang="ts">
import { computed } from 'vue'
import Field from './Field.vue'

interface Props {
  label: string
  footer?: string
  // Shown after the label, e.g. "Fill crop (%)".
  unit?: string
  // Options that only affect the panel's own copy get the raw mark.
  raw?: boolean
  value?: number | string
  step?: string
}

const props = withDefaults(defineProps<Props>(), { step: 'any' })
const labelText = computed(() => (props.unit ? `${props.label} (${props.unit})` : props.label))
</script>

<template>
  <Field :label="labelText" :footer="props.footer" :raw="props.raw">
    <input type="number" :value="props.value" :step="props.step" />
  </Field>
</template>
