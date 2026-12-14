import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts, which is rooted in web/ and runs the Hono dev server.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Cron times are read in the server's time zone: the tests' cases are in Warsaw (test/helpers/time.ts).
    env: { TZ: 'Europe/Warsaw' },
  },
})
