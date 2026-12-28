import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { retryImage } from './directives/retry-image'
import './styles/brutalist/index.scss'

createApp(App).use(router).directive('retry-image', retryImage).mount('#app')
