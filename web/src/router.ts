import { createRouter, createWebHashHistory } from 'vue-router'
import { pageTitle } from './composables/usePageTitle'
import HomeView from './views/HomeView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** The page's part of the tab title; a page can refine it with usePageTitle. */
    title?: string
    /** A panel's page, or one of its dialogs (the panel's name in params.panel). */
    panel?: boolean
  }
}

/** A page's dialog: a child route of the page that draws nothing itself; the page opens the dialog the route names (useDialogRoutes). */
const dialog = { render: () => null }

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // Home is the panels list.
    { path: '/', name: 'home', component: HomeView, meta: { title: 'Panels' } },
    { path: '/panels', redirect: '/' },
    {
      path: '/panels/:panel',
      component: () => import('./views/PanelView.vue'),
      // Only the panel's user-given name: the dialogs' params are read from the route (usePanelDialogs).
      props: (to) => ({ panel: String(to.params.panel) }),
      meta: { title: 'Panel', panel: true },
      children: [
        { path: '', name: 'panel', component: dialog },
        { path: 'settings', name: 'panel-settings', component: dialog },
        { path: 'entries/new/:type(image|url|playlist|wake|now)', name: 'panel-entry-new', component: dialog },
        { path: 'entries/:entryId(\\d+)', name: 'panel-entry', component: dialog },
        { path: 'pictures/:entryId(\\d+)', name: 'panel-picture', component: dialog },
      ],
    },
    {
      path: '/playlists',
      component: () => import('./views/PlaylistsView.vue'),
      meta: { title: 'Playlists' },
      children: [
        { path: '', name: 'playlists', component: dialog },
        { path: ':playlistId(\\d+)', name: 'playlist', component: dialog },
      ],
    },
    // A picture sent from another page (?url=, or handed over with postMessage): it opens in a panel's entry dialog.
    { path: '/send', name: 'send', component: () => import('./views/SendView.vue'), meta: { title: 'Send picture' } },
    { path: '/certificates', name: 'certificates', component: () => import('./views/CertificatesView.vue'), meta: { title: 'Certificates' } },
    { path: '/about', name: 'about', component: () => import('./views/AboutView.vue'), meta: { title: 'About' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.afterEach((to) => {
  document.title = pageTitle(to.meta.title)
})
