<script setup lang="ts">
import Button from './Button.vue'

/*
 * "Upload image", or, while the panel's app counts as not installed (no
 * installedAt), a red "Install app" in its place: the server only looks after
 * a panel's app once it was installed from here.
 */

interface Props {
  /** The panel's app was installed (its state's installedAt is set). */
  installed: boolean
  size?: 'md' | 'sm'
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), { size: 'md', disabled: false })
defineEmits<{ upload: []; install: [] }>()
</script>

<template>
  <Button v-if="props.installed" variant="primary" :size="props.size" icon="upload" :disabled="props.disabled" @click="$emit('upload')">
    Upload image
  </Button>
  <Button
    v-else
    variant="danger"
    :size="props.size"
    icon="upload"
    title="The server does not look after this panel's app until it is installed from here"
    :disabled="props.disabled"
    @click="$emit('install')"
  >
    Install app
  </Button>
</template>
