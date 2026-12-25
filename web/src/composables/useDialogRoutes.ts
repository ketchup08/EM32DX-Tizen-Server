import { watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

/*
 * A page's dialogs on routes of their own (child routes of the page's,
 * router.ts). The editors keep their own state; this keeps it and the route
 * in step, both ways: a route opens its dialog (once its data is there), a
 * dialog opened leads to its route, one closed (saved, cancelled) back to the
 * page, and the page's route closes them all. So Back closes a dialog, and a
 * dialog can be linked to.
 *
 * Leaving a dialog by the route (Back, a link) while its draft has changes
 * asks first; closing it in the dialog itself does not.
 */

export interface PageDialogs {
  /** The page's own route: no dialog open. */
  page: () => RouteLocationRaw & { name: string }
  /** What the dialogs open from is there. */
  ready: () => boolean
  /** The route of the dialog open now; null: none. */
  routeOfOpen: () => RouteLocationRaw | null
  /** The draft of the dialog open now, to tell whether it changed; null: none. */
  draft: () => unknown
  /** Opens the dialog the route names, if it is not open already; false: there is none such. The page's own route closes them all. */
  open: (route: ReturnType<typeof useRoute>) => boolean
}

/** A draft as text, to tell a changed one: a new file by its name, size and time (it does not stringify). */
const snapshot = (x: unknown) => JSON.stringify(x, (_k, v: unknown) => (v instanceof File ? `file:${v.name}:${v.size}:${v.lastModified}` : v))

export function useDialogRoutes({ page, ready, routeOfOpen, draft, open }: PageDialogs) {
  const route = useRoute()
  const router = useRouter()

  /** What the open dialog's draft was when it opened (or when its route came), to tell whether it changed. */
  let opened: string | null = null
  const current = () => {
    const now = draft()
    return now === null ? null : snapshot(now)
  }
  const dirty = () => {
    const now = current()
    return now !== null && now !== opened
  }

  const openPath = () => {
    const to = routeOfOpen()
    return to && router.resolve(to).fullPath
  }

  /** Back to the page: back in the history when the page is where the dialog came from, else in its place (no dialog to come back to). */
  function toPage() {
    const target = router.resolve(page())
    if (router.options.history.state.back === target.fullPath) router.back()
    else void router.replace(target)
  }

  // The route opens its dialog: when it changes, and when the data first comes. One there is not goes to the page.
  watch(
    () => [route.fullPath, ready()],
    () => {
      if (!ready()) return
      if (!open(route)) return void router.replace(page())
      opened = current()
    },
    { immediate: true },
  )

  // A dialog opened or closed by the page leads to its route, or back to the page.
  watch(openPath, (to) => {
    if (!ready()) return
    if (to === null) {
      if (route.name !== page().name) toPage()
      return
    }
    if (to === route.fullPath) return
    opened = current()
    // From the page, a new step in the history (Back closes it); from another dialog's route (a new entry's type changed), in its place.
    void (route.name === page().name ? router.push(to) : router.replace(to))
  })

  const confirmed = () => !dirty() || confirm('Leave the dialog? Its changes are not saved.')
  // Only when the route takes the open dialog away (not when it is the route of what is open).
  onBeforeRouteUpdate((to) => openPath() === to.fullPath || confirmed())
  onBeforeRouteLeave(confirmed)
}
