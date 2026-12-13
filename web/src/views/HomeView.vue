<script setup lang="ts">
import { ref, onMounted } from 'vue'

const message = ref('Loading…')

onMounted(async () => {
  try {
    const res = await fetch('/hello')
    const data: { message: string } = await res.json()
    message.value = data.message
  } catch {
    message.value = 'Could not reach the API'
  }
})
</script>

<template>
  <h1>Hello world from Vue</h1>
  <p>API says: {{ message }}</p>
</template>
