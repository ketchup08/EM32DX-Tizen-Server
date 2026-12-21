import { createRouter, createWebHashHistory } from 'vue-router'
import { pageTitle } from './composables/usePageTitle'
import HomeView from './views/HomeView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** The page's part of the tab title; a page can refine it with usePageTitle. */
    title?: string
  }
}

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // Home is the panels list.
    { path: '/', name: 'home', component: HomeView, meta: { title: 'Panels' } },
    { path: '/panels', redirect: '/' },
    { path: '/panels/:id', name: 'panel', component: () => import('./views/PanelView.vue'), props: true, meta: { title: 'Panel' } },
    { path: '/certificates', name: 'certificates', component: () => import('./views/CertificatesView.vue'), meta: { title: 'Certificates' } },
    { path: '/about', name: 'about', component: () => import('./views/AboutView.vue'), meta: { title: 'About' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.afterEach((to) => {
  document.title = pageTitle(to.meta.title)
})
