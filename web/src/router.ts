import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/panels', name: 'panels', component: () => import('./views/PanelsView.vue') },
    { path: '/panels/:id', name: 'panel', component: () => import('./views/PanelView.vue'), props: true },
    { path: '/certificates', name: 'certificates', component: () => import('./views/CertificatesView.vue') },
    { path: '/about', name: 'about', component: () => import('./views/AboutView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
