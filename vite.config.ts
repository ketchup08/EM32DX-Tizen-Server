import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import devServer, { defaultOptions } from '@hono/vite-dev-server'
import { panelApp } from './panel-app/vite-plugin.js'
import { loadDotEnv } from './src/lib/env.js'
import type { WebSocketHub } from './src/lib/websocket/hub.js'

// PORT is read here, before the app is loaded.
loadDotEnv()

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// The panels' app (/p/<id>/panel/app/app.js) and the API always go to Hono, even
// where a default pattern (any .js) would hand them to Vite.
const toHono = /^\/(?:p|api)\//
const exclude = [...defaultOptions.exclude, /^\/$/, /^\/src\//, /^\/assets\//, /^\/test\.html$/].map((pattern) =>
  pattern instanceof RegExp ? new RegExp(`^(?!${toHono.source.slice(1)})(?:${pattern.source})`, pattern.flags) : pattern,
)

// The WebSocket clients (/ws) go past Vite — its own HMR has the upgrades for
// other paths — to the server's hub, which the app registers when it loads.
function websockets(): Plugin {
  return {
    name: 'em32dx-websockets',
    configureServer(server) {
      server.httpServer?.on('upgrade', (req, socket, head) => {
        ;(globalThis as { em32dxWebSocket?: WebSocketHub }).em32dxWebSocket?.handleUpgrade(req, socket, head)
      })
    },
  }
}

export default defineConfig({
  root: 'web',
  plugins: [
    vue(),
    panelApp(),
    websockets(),
    devServer({
      entry: fromRoot('src/app.ts'),
      export: 'app',
      exclude,
    }),
  ],

  server: {
    port: Number(process.env.PORT ?? 37291),
    strictPort: true,
    // Panels fetch their app from this server, so listen on the network, not only on localhost.
    host: true,
  },

  builder: {},

  build: {
    outDir: fromRoot('dist/public'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: fromRoot('web/index.html'),
        test: fromRoot('web/test.html'),
      },
    },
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