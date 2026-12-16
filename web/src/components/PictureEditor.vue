<script setup lang="ts">
import type { ImageInfo, RenderOptions } from '../api'
import type { Picture } from '../picture'
import { layered } from '../render-options'
import PreviewImage from './PreviewImage.vue'
import RenderOptionsForm from './RenderOptionsForm.vue'

/*
 * One picture and how it is shown (see picture.ts): its entry's render
 * options, over the panel's (as being edited). The thumbnail is rendered by the server, as the
 * panel gets it, a moment after the last change.
 */

const picture = defineModel<Picture>({ required: true })
const props = defineProps<{ panelId: string; images: ImageInfo[]; portrait: boolean; panelOptions: RenderOptions }>()

/** Thumbnail size on the page; rendered at twice that for sharp screens. */
const width = () => (props.portrait ? 72 : 160)
const stored = () => (picture.value.image ? (props.images.find((i) => i.fileId === picture.value.image) ?? null) : null)

function pick(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (file) Object.assign(picture.value, { file, image: null })
}

function clear() {
  Object.assign(picture.value, { file: null, image: null })
}
</script>

<template>
  <div class="picture">
    <template v-if="picture.file || stored()">
      <span class="thumb" :style="{ width: `${width()}px` }" :class="{ portrait }">
        <PreviewImage
          :panel-id="panelId"
          :image="picture.file ? null : picture.image"
          :file="picture.file"
          :options="layered(panelOptions, picture.options)"
          :width="width() * 2"
          :title="picture.file ? `${picture.file.name} (stored when the scheduler is saved)` : stored()!.title"
        />
      </span>
      <span class="options">
        <RenderOptionsForm v-model="picture.options" level="entry" :below="[panelOptions]" />
        <button type="button" class="secondary" title="Choose another picture" @click="clear">×</button>
      </span>
    </template>
    <label v-else class="upload missing">
      <input type="file" accept="image/png,image/jpeg" required @change="pick" />
      <span>picture needed</span>
    </label>
  </div>
</template>

<style scoped>
.picture {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
.thumb {
  display: inline-block;
  flex: none;
  aspect-ratio: 16 / 9;
  background: #f3f3f3;
  border: 1px solid #ddd;
}
.thumb.portrait {
  aspect-ratio: 9 / 16;
}
.options {
  display: flex;
  gap: 0.3rem;
  align-items: center;
  flex-wrap: wrap;
}
.upload.missing span {
  color: #b00020;
  font-size: 0.85em;
}
.upload input {
  max-width: 13rem;
}
</style>
