<template>
  <p class="note">
    <slot />
  </p>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.note {
  margin: $space-3 0 0;
  font-size: $fs-body;
  font-weight: 700;
  color: var(--muted);
}
</style>
