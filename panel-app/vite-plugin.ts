/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url'
import { build, normalizePath, type Plugin, type Rolldown } from 'vite'

const ENTRY = normalizePath(fileURLToPath(new URL('./app.ts', import.meta.url)))
const QUERY = '?script'

/** The panel's browser: Tizen 6.0 (config.xml, required_version) is Chromium 76. */
const TARGET = 'chrome76'

/** app.ts and whatever it imports, as one plain script (not a module, not minified: the panel's log gives line numbers). */
async function buildApp(): Promise<{ code: string; files: string[] }> {
  const built = (await build({
    configFile: false,
    envDir: false,
    logLevel: 'warn',
    build: {
      write: false,
      target: TARGET,
      minify: false,
      lib: { entry: ENTRY, formats: ['iife'], name: 'PanelApp', fileName: () => 'app.js' },
      // Strict, as the modules are when they are checked. Inside the script's function: at its top it
      // would not count, as the server puts a line in front (AppPackages.appCode).
      rolldownOptions: { output: { strict: false, intro: '"use strict";' } },
    },
  })) as Rolldown.RolldownOutput[]
  const [chunk, ...others] = built.flatMap((b) => b.output)
  if (chunk?.type !== 'chunk' || others.length) throw new Error('the panel app must build to a single app.js')
  return { code: chunk.code, files: chunk.moduleIds }
}

/**
 * `import appJs from '…/panel-app/app.ts?script'`: the panel's app built to
 * one app.js, as a string. Used by the server's build, the dev server and the
 * tests, so all three serve the same code. A build also writes it to
 * dist/panel-app/app.js, to look at; the server has its own copy inside.
 */
export function panelApp(): Plugin {
  return {
    name: 'em32dx-panel-app',
    enforce: 'pre',
    resolveId(source) {
      return source.endsWith(`/panel-app/app.ts${QUERY}`) ? ENTRY + QUERY : null
    },
    async load(id) {
      if (id !== ENTRY + QUERY) return null
      const { code, files } = await buildApp()
      for (const file of files) this.addWatchFile(file)
      if (this.environment.mode === 'build') this.emitFile({ type: 'prebuilt-chunk', fileName: 'panel-app/app.js', code })
      return { code: `export default ${JSON.stringify(code)}`, moduleType: 'js' }
    },
    // Vitest keeps what it transformed for the next run and looks at app.ts alone, not at what it
    // imports: the tests would run an older app after a change there.
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ id }) => (id === ENTRY + QUERY ? false : undefined))
    },
  }
}
