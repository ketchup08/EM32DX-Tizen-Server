import { defineConfig } from 'vitest/config'
import { panelApp } from './panel-app/vite-plugin.js'

// Separate from vite.config.ts, which is rooted in web/ and runs the Hono dev server.
export default defineConfig({
  plugins: [panelApp()],
  test: {
    include: ['test/**/*.test.ts'],
    // The single-file component tests run with the Vue plugin (vitest.components.config.ts).
    exclude: ['**/node_modules/**', '**/dist/**', 'test/web/components/**'],
    environment: 'node',
    // Some tests render 2560x1440 pictures, and the suite's own heavy cases take longer than the default 5s.
    testTimeout: 30_000,
    // Cron times are read in the server's time zone: the tests' cases are in Warsaw (test/helpers/time.ts).
    env: { TZ: 'Europe/Warsaw' },
  },
})
