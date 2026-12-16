<script setup lang="ts">
export interface PanelFormModel {
  name: string
  host: string
  pin: string
}

const model = defineModel<PanelFormModel>({ required: true })
defineProps<{ submitLabel: string; editing?: boolean; pinSet?: boolean }>()
const emit = defineEmits<{ submit: [] }>()
</script>

<template>
  <form class="panel-form" @submit.prevent="emit('submit')">
    <label>Name <input v-model="model.name" required placeholder="Living room" /></label>
    <label>Address <input v-model="model.host" required placeholder="192.168.1.50" /></label>
    <label>
      MDC PIN
      <input v-model="model.pin" type="password" autocomplete="off" :placeholder="editing && pinSet ? 'unchanged' : '0000'" />
    </label>
    <button type="submit">{{ submitLabel }}</button>
  </form>
</template>

<style scoped>
.panel-form {
  display: grid;
  gap: 0.75rem;
  max-width: 32rem;
  margin-bottom: 0.75rem;
}
label {
  display: grid;
  gap: 0.25rem;
}
small {
  color: #666;
}

</style>
