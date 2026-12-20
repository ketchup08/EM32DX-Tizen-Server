import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** Migrated to the brutalist components: the old global view styles stay out (App.vue). */
    brutalist?: boolean
  }
}

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // Home is the panels list.
    { path: '/', name: 'home', component: HomeView, meta: { brutalist: true } },
    { path: '/panels', redirect: '/' },
    { path: '/panels/:id', name: 'panel', component: () => import('./views/PanelView.vue'), props: true },
    { path: '/certificates', name: 'certificates', component: () => import('./views/CertificatesView.vue') },
    { path: '/about', name: 'about', component: () => import('./views/AboutView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
