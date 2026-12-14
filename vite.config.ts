import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import devServer, { defaultOptions } from '@hono/vite-dev-server'
import { loadDotEnv } from './src/lib/env.js'

// PORT is read here, before the app is loaded.
loadDotEnv()

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  root: 'web',
  plugins: [
    vue(),
    devServer({
      entry: fromRoot('src/app.ts'),
      export: 'app',
      exclude: [...defaultOptions.exclude, /^\/$/],
    }),
  ],

  server: {
    port: Number(process.env.PORT ?? 37291),
    strictPort: true,
  },

  builder: {},

  build: {
    outDir: fromRoot('dist/public'),
    emptyOutDir: true,
  },

  environments: {
    ssr: {
      build: {
        outDir: fromRoot('dist'),
        emptyOutDir: false,
        rolldownOptions: { input: fromRoot('src/index.ts') },
      },
    },
  },
})
