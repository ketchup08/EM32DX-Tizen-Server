import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts, which is rooted in web/ and runs the Hono dev server.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // One integration test renders full-size panel pictures and needs more
    // than the 5s default on slower machines (it fails on a clean checkout too).
    testTimeout: 15000,
    // Cron times are read in the server's time zone: the tests' cases are in Warsaw (test/helpers/time.ts).
    env: { TZ: 'Europe/Warsaw' },
  },
})
