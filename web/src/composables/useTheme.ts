import { computed, ref } from 'vue'

/*
 * The brutalist theme, shared by every component: `brutal` is the default
 * (no attribute), `north` sets html[data-theme="north"], which swaps the
 * colour tokens (styles/brutalist/index.scss). Remembered in localStorage.
 */

export const THEMES = ['brutal', 'north'] as const
export type Theme = (typeof THEMES)[number]
export const THEME_LABELS: Record<Theme, string> = { brutal: 'Brutal', north: 'North' }

const KEY = 'em32dx-theme'
const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)
const theme = ref<Theme>(stored === 'north' ? 'north' : 'brutal')
apply(theme.value)

function apply(value: Theme): void {
  if (typeof document === 'undefined') return
  if (value === 'brutal') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', value)
}

function set(value: Theme): void {
  theme.value = value
  apply(value)
  localStorage.setItem(KEY, value)
}

export function useTheme() {
  return {
    theme: computed(() => theme.value),
    label: computed(() => THEME_LABELS[theme.value]),
    set,
    toggle: () => set(theme.value === 'brutal' ? 'north' : 'brutal'),
  }
}
