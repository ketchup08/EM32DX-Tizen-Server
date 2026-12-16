<script setup lang="ts">
import type { RenderOptionInfo } from '../api'

/*
 * One render option's field, by its input (render/describe.ts): a choice a
 * select, a number a number input, a toggle a checkbox. `value` is what is
 * set at this level (undefined: nothing, `inherited` applies); an emptied
 * number sets nothing.
 */

const props = defineProps<{ option: RenderOptionInfo; value: unknown; inherited: unknown; showLabel: boolean; disabled?: boolean }>()
const emit = defineEmits<{ set: [value: unknown] }>()

const shown = () => props.value ?? props.inherited
const placeholder = () => (props.inherited === null || props.inherited === undefined ? 'not set' : String(props.inherited))
const rawOnly = () => !props.option.targets.includes('view')
const title = () =>
  [props.option.description ?? props.option.label, rawOnly() ? 'Only in the panel\'s copy: tick "Show raw" to see it in the previews.' : '']
    .filter(Boolean)
    .join('\n')

function typed(text: string) {
  emit('set', text.trim() === '' ? undefined : Number(text))
}
</script>

<template>
  <label class="field" :title="title()">
    <span v-if="showLabel || option.input.kind === 'toggle'">{{ option.label }}<sup v-if="rawOnly()">raw</sup></span>
    <select v-if="option.input.kind === 'choice'" :value="shown()" :disabled="disabled" @change="emit('set', ($event.target as HTMLSelectElement).value)">
      <option v-for="v in option.input.values" :key="v" :value="v">{{ option.input.labels[v] }}</option>
    </select>
    <input
      v-else-if="option.input.kind === 'toggle'"
      type="checkbox"
      :checked="shown() === true"
      :disabled="disabled"
      @change="emit('set', ($event.target as HTMLInputElement).checked)"
    />
    <template v-else>
      <input
        class="number"
        type="number"
        :value="value ?? ''"
        :placeholder="placeholder()"
        :min="option.input.min ?? undefined"
        :max="option.input.max ?? undefined"
        :step="option.input.integer ? 1 : 'any'"
        :disabled="disabled"
        @input="typed(($event.target as HTMLInputElement).value)"
      />
      <span v-if="option.unit">{{ option.unit }}</span>
    </template>
  </label>
</template>

<style scoped>
.field {
  display: inline-flex;
  gap: 0.3rem;
  align-items: center;
}
.number {
  width: 5rem;
}
sup {
  font-size: 0.65em;
  color: #888;
  margin-left: 0.1em;
}
</style>
