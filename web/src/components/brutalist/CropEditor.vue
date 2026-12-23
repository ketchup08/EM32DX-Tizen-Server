<script setup lang="ts">
import { computed, ref } from 'vue'
import { type Area, areaAt, largestArea, MIN_SCALE, moved, scaled, scaleOf } from '../../crop'
import Button from './Button.vue'

/*
 * Fill's crop by hand (crop.ts): the whole picture (`src`, as uploaded) with
 * the part shown on the screen (of the screen's shape, `screen`) framed over
 * it. Drag the frame to move it, the slider or the wheel to size it; a click
 * beside it puts it there. No area yet (null): the middle, the largest.
 */

const area = defineModel<Area | null>({ required: true })
const props = defineProps<{ src: string; screen: { width: number; height: number } }>()

const picture = ref<{ width: number; height: number } | null>(null)
const box = ref<HTMLElement | null>(null)

const shown = computed(() => (picture.value ? (area.value ?? largestArea(picture.value, props.screen)) : null))
const scale = computed(() => (picture.value && shown.value ? scaleOf(shown.value, picture.value, props.screen) : 1))
const frame = computed(() => {
  const a = shown.value
  return a ? { left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` } : {}
})

function loaded(e: Event) {
  const img = e.target as HTMLImageElement
  picture.value = { width: img.naturalWidth, height: img.naturalHeight }
}

/** The pointer's place on the picture, in shares. */
function at(e: PointerEvent | WheelEvent): { x: number; y: number } {
  const r = box.value!.getBoundingClientRect()
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
}

let drag: { from: { x: number; y: number }; start: Area } | null = null

function down(e: PointerEvent) {
  if (!picture.value || !shown.value || e.button !== 0) return
  e.preventDefault()
  const p = at(e)
  // Beside the frame: the frame goes there first.
  const onFrame = (e.target as HTMLElement).classList.contains('crop__frame')
  const start = onFrame ? shown.value : areaAt(p.x, p.y, scale.value, picture.value, props.screen)
  if (!onFrame) area.value = start
  drag = { from: p, start }
  box.value!.setPointerCapture(e.pointerId)
}

function move(e: PointerEvent) {
  if (!drag) return
  const p = at(e)
  area.value = moved(drag.start, p.x - drag.from.x, p.y - drag.from.y)
}

function up() {
  drag = null
}

function resize(to: number) {
  if (picture.value && shown.value) area.value = scaled(shown.value, to, picture.value, props.screen)
}

function wheel(e: WheelEvent) {
  e.preventDefault()
  resize(scale.value * (e.deltaY > 0 ? 1.05 : 1 / 1.05))
}
</script>

<template>
  <div class="crop">
    <span class="crop__label">Crop</span>
    <div
      ref="box"
      class="crop__box"
      :style="picture ? { aspectRatio: `${picture.width} / ${picture.height}`, width: `min(100%, ${(50 * picture.width) / picture.height}vh)` } : {}"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @wheel="wheel"
    >
      <img :src="src" alt="" draggable="false" @load="loaded" />
      <span v-if="shown" class="crop__frame" :style="frame" />
    </div>
    <div class="crop__controls">
      <label class="crop__size">
        <span>Size</span>
        <input
          type="range"
          :min="MIN_SCALE"
          max="1"
          step="0.01"
          :value="scale"
          :disabled="!picture"
          @input="resize(Number(($event.target as HTMLInputElement).value))"
        />
      </label>
      <Button size="sm" :disabled="!area" @click="area = null">Reset</Button>
    </div>
    <span class="crop__footer">Drag the frame to choose what the screen shows; the slider or the wheel sizes it.</span>
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.crop {
  display: grid;
  gap: $space-1;
}

.crop__label,
.crop__size span {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

// The whole picture, as large as fits; the frame dims what is cut off.
.crop__box {
  position: relative;
  overflow: hidden;
  margin: 0 auto;
  border: $border solid var(--ink);
  background: var(--thumb-a);
  touch-action: none;
  user-select: none;
  cursor: crosshair;

  img {
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
}

.crop__frame {
  position: absolute;
  box-sizing: border-box;
  border: 2px solid var(--accent);
  outline: 1px solid var(--ink);
  box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.55);
  cursor: move;
}

.crop__controls {
  display: flex;
  align-items: center;
  gap: $space-3;
}

.crop__size {
  flex: 1;
  display: flex;
  align-items: center;
  gap: $space-2;

  input {
    flex: 1;
  }
}

.crop__footer {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}
</style>
