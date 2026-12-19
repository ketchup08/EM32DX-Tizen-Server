<template>
  <span class="hint">
    <slot />
  </span>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.hint {
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
</style>
