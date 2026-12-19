<script setup lang="ts">
import Field from './Field.vue'

interface Props {
  label: string
  footer?: string
  type?: 'text' | 'password' | 'time'
  value?: string
  placeholder?: string
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), { type: 'text' })
</script>

<template>
  <Field :label="props.label" :footer="props.footer">
    <input :type="props.type" :value="props.value" :placeholder="props.placeholder" :disabled="props.disabled" />
  </Field>
</template>
