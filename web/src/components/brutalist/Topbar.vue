<script setup lang="ts">
import { ref } from 'vue'

withDefaults(defineProps<{ crumb?: string }>(), { crumb: 'Home / Living room' })

const brutal = ref(true)
</script>

<template>
  <!-- The detail page's dark topbar: breadcrumb, live pill, theme switcher. -->
  <div class="topbar">
    <span class="topbar__crumb">{{ crumb }}</span>
    <span class="topbar__live"><i />Live</span>
    <button class="topbar__theme" type="button" @click="brutal = !brutal">
      Theme: {{ brutal ? 'Brutal' : 'Light' }}
    </button>
  </div>
</template>

<style scoped lang="scss">
/* The mock's topbar: dark strip, breadcrumb left, live right, theme toggle. */
.topbar {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 58px;
  flex: 0 0 58px;
  padding: 0 22px;
  box-sizing: border-box;
  background: #182129;
  color: #e4e9ec;
}

.topbar__crumb {
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.75;
}

.topbar__live {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  padding: 6px 10px;
  background: #fbfcfd;
  color: #182129;
  border: 3px solid #182129;
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;

  i {
    width: 9px;
    height: 9px;
    background: #22a95f;
    border: 2px solid #182129;
  }
}

.topbar__theme {
  margin-left: 8px;
  padding: 8px 11px;
  background: #e4e9ec;
  color: #182129;
  border: 2px solid #e4e9ec;
  font: inherit;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;

  &:hover {
    background: #3f7f9e;
    color: #e4e9ec;
    border-color: #3f7f9e;
  }
}
</style>
