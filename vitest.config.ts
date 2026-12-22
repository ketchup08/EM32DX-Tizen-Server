import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts, which is rooted in web/ and runs the Hono dev server.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Heavy tests render 2560x1440 pictures and the suite runs files in parallel;
    // the default 5s is too tight on a loaded machine (it fails on a clean checkout).
    testTimeout: 30_000,
    // Cron times are read in the server's time zone: the tests' cases are in Warsaw (test/helpers/time.ts).
    env: { TZ: 'Europe/Warsaw' },
  },
})
