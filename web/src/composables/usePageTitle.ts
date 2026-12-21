import { onBeforeUnmount, watchEffect } from 'vue'

export const APP_TITLE = 'EM32DX'

/** "Page · EM32DX", or the app name alone without a page. */
export function pageTitle(page?: string | null): string {
  return page ? `${page} · ${APP_TITLE}` : APP_TITLE
}

/**
 * Keeps the tab title on a value only the page knows (a panel's name, once
 * loaded). Until it has one, the route's meta.title set by the router stays.
 */
export function usePageTitle(page: () => string | null | undefined): void {
  const stop = watchEffect(() => {
    const p = page()
    if (p) document.title = pageTitle(p)
  })
  onBeforeUnmount(stop)
}
