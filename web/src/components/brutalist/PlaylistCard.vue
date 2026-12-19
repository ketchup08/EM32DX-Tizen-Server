<script setup lang="ts">
import Button from './Button.vue'
import Card from './Card.vue'
import Hint from './Hint.vue'
import Icon from './Icon.vue'
import ImageBox from './ImageBox.vue'
import Note from './Note.vue'

interface Props {
  title: string
  meta: string
  image: string
  imageAlt: string
  note: string
  count: string
  dots?: number
  activeIndex?: number
}

const props = withDefaults(defineProps<Props>(), { dots: 3, activeIndex: 0 })
</script>

<template>
  <Card class="pl-card">
    <template #header>
      <h2><Icon name="playlist" />Playlist</h2>
      <Hint>next at wake</Hint>
      <span class="spacer"></span>
      <span class="pl-count">{{ props.count }}</span>
    </template>
    <div class="pl-body">
      <ImageBox :src="props.image" :alt="props.imageAlt">
        <span class="pl-tag">next in playlist</span>
      </ImageBox>
      <div>
        <div class="pl-title">{{ props.title }}</div>
        <div class="pl-meta">{{ props.meta }}</div>
        <div class="pl-dots">
          <span
            v-for="i in props.dots"
            :key="i"
            :class="{ on: i - 1 === props.activeIndex }"
          ></span>
        </div>
        <div class="pl-actions">
          <Button variant="primary" icon="chevron">Next</Button>
          <Hint>Preview</Hint>
        </div>
        <Note>{{ props.note }}</Note>
      </div>
    </div>
  </Card>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.pl-card {
  margin-top: $space-4;
}

.card__head h2 {
  margin: 0;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  display: inline-flex;
  align-items: center;
  gap: $space-2;
}

.pl-count {
  font-size: $fs-body;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  border: $border solid var(--ink);
  background: var(--card);
  color: var(--ink);
  padding: 2px $space-2;
}

.pl-body {
  display: grid;
  grid-template-columns: 1fr;
  gap: $space-4;
}

.pl-tag {
  position: absolute;
  top: $space-2;
  left: $space-2;
  background: var(--ink);
  color: var(--paper);
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  padding: $space-1 $space-2;
}

.pl-title {
  font-size: $fs-title;
  font-weight: 900;
  letter-spacing: -0.02em;
  text-transform: uppercase;
}

.pl-meta {
  margin-top: $space-1;
  font-size: $fs-body;
  font-weight: 700;
  color: var(--muted);
}

.pl-dots {
  display: flex;
  gap: $space-1;
  margin-top: $space-3;

  span {
    width: 9px;
    height: 9px;
    border: $border-thin solid var(--ink);
    background: var(--card);

    &.on {
      background: var(--ink);
    }
  }
}

.pl-actions {
  display: flex;
  align-items: center;
  gap: $space-3;
  margin-top: $space-4;

  .btn {
    min-width: 140px;
  }
}
</style>
