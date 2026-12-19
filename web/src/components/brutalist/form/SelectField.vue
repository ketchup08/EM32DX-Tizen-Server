<script setup lang="ts">
import Field from './Field.vue'

interface Props {
  label: string
  footer?: string
  options: string[]
  value?: string
}

const props = defineProps<Props>()
</script>

<template>
  <Field :label="props.label" :footer="props.footer">
    <select>
      <option v-for="o in props.options" :key="o" :selected="o === props.value">{{ o }}</option>
    </select>
  </Field>
</template>
