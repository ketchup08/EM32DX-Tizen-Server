import { Scalar } from '@scalar/hono-api-reference'
import { AuthorChangedError, CertificateError } from './lib/certificates/store.js'
import type { Context } from './lib/context.js'
import { MdcError } from './lib/mdc/index.js'
import { NoSuchEntry, NoSuchPanel, PanelAppError } from './lib/panel-app/errors.js'
import { PanelError } from './lib/panels/registry.js'
import { createRouter } from './lib/router.js'
import { SettingsError } from './lib/settings.js'
import { certificatesRoutes } from './routes/certificates.js'
import { panelRoutes } from './routes/panel.js'
import { panelsRoutes } from './routes/panels.js'
import { renderOptionsRoutes } from './routes/render-options.js'
import { settingsRoutes } from './routes/settings.js'

export function createApp(ctx: Context) {
  const app = createRouter()

  app.route('/api/settings', settingsRoutes(ctx))
  app.route('/api/panels', panelsRoutes(ctx))
  app.route('/api/render-options', renderOptionsRoutes())
  app.route('/api/certificates', certificatesRoutes(ctx))
  // What each panel's app and launcher call
  app.route('/p/:panelId/panel', panelRoutes(ctx))

  app.onError((err, c) => {
    const status = errorStatus(err)
    if (status === 500) console.error(err)
    return c.json({ error: status === 500 ? 'Internal error' : err.message, issues: [] }, status)
  })

  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'EM32DX Tizen Server', version: '0.0.1' },
  })

  app.get('/docs', Scalar({ url: '/openapi.json', showDeveloperTools: 'never', operationTitleSource: 'path' }))
  return app
}

function errorStatus(err: Error): 400 | 404 | 409 | 500 | 502 {
  if (err instanceof NoSuchEntry || err instanceof NoSuchPanel) return 404
  if (err instanceof AuthorChangedError) return 409
  if (err instanceof MdcError) return 502
  if (err instanceof CertificateError || err instanceof PanelError || err instanceof PanelAppError || err instanceof SettingsError) {
    return 400
  }
  return 500
}
