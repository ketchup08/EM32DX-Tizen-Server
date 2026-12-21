import { onBeforeUnmount, watchEffect } from 'vue'
import type { PanelStatusKind } from '../panel-status'

/*
 * The tab icon as the panel's status light: the same square, edge and colour
 * as StatusLed.vue (keep these in step with $status in _variables.scss).
 * Browsers do not animate favicons, so "working" is plain green.
 */
const FILL: Record<PanelStatusKind, string> = {
  awake: '#22a95f',
  working: '#22a95f',
  pending: '#3b7dd8',
  late: '#e5484d',
  setup: '#e5484d',
  asleep: '#f2c230',
  deep: '#9aa3a8',
}

function ledIcon(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10" fill="${fill}" stroke="#111" stroke-width="1.5"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** The icon of pages without a panel: an empty light. Same as index.html's. */
export const DEFAULT_FAVICON = ledIcon('#ffffff')

function setFavicon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.type = 'image/svg+xml'
  link.href = href
}

/** Shows the status kind in the tab icon while the page is open; back to the default after. */
export function useStatusFavicon(kind: () => PanelStatusKind | null | undefined): void {
  const stop = watchEffect(() => {
    const k = kind()
    setFavicon(k ? ledIcon(FILL[k]) : DEFAULT_FAVICON)
  })
  onBeforeUnmount(() => {
    stop()
    setFavicon(DEFAULT_FAVICON)
  })
}
