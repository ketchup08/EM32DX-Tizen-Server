import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Component tests: the real single-file components, in a DOM, with the API mocked.
// The main suite (vitest.config.ts) stays node-only for the server/logic tests.
export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['test/web/components/**/*.test.ts'],
    environment: 'jsdom',
  },
})