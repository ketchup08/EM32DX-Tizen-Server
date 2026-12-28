import { Scalar } from '@scalar/hono-api-reference'
import { AuthorChangedError, CertificateError } from './lib/certificates/store.js'
import type { Context } from './lib/context.js'
import { MdcError } from './lib/mdc/index.js'
import { PreviewBusyError } from './lib/panel-app/pictures/render-limiter.js'
import { NoSuchEntry, NoSuchPanel, PanelAppError } from './lib/panel-app/errors.js'
import { PanelError } from './lib/panels/registry.js'
import { createRouter } from './lib/router.js'
import { SettingsError } from './lib/settings.js'
import { certificatesRoutes } from './routes/certificates.js'
import { panelRoutes } from './routes/panel.js'
import { panelsRoutes } from './routes/panels.js'
import { playlistsRoutes } from './routes/playlists.js'
import { renderOptionsRoutes } from './routes/render-options.js'
import { settingsRoutes } from './routes/settings.js'

export function createApp(ctx: Context) {
  const app = createRouter()

  app.route('/api/settings', settingsRoutes(ctx))
  app.route('/api/panels', panelsRoutes(ctx))
  app.route('/api/playlists', playlistsRoutes(ctx))
  app.route('/api/render-options', renderOptionsRoutes())
  app.route('/api/certificates', certificatesRoutes(ctx))
  // What each panel's app and launcher call
  app.route('/p/:panelId/panel', panelRoutes(ctx))

  app.onError((err, c) => {
    if (err instanceof PreviewBusyError) {
      // Busy is not a failure: the queue was full, so the client should ask again.
      c.header('Retry-After', err.retryAfter)
      return c.json({ error: 'Busy: previews are queued, try again in a moment', issues: [] }, 503)
    }
    const status = errorStatus(err)
    if (status === 500) console.error(err)
    return c.json({ error: status === 500 ? 'Internal error' : err.message, issues: [] }, status)
  })

  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'EM32DX Tizen Server',
      version: '0.0.1',
      // OpenAPI has no representation for a WebSocket endpoint, so the one
      // the server speaks (src/lib/websocket/hub.ts) is described here;
      // Scalar shows the description above the operations.
      description: `
## WebSocket \`/ws\`

Live panel events, pushed over a WebSocket connection at the same host and
port as this API (\`ws://<host>/ws\`). Connect and stay connected; there is no
handshake beyond opening the connection. Every message is a JSON object with a
\`type\`; every event carries the \`panelId\` it happened on. The server sends, it
never asks — messages from the client are ignored.

On connect the server sends one message:

\`\`\`json
{ "at": "2026-12-16T23:00:00.000Z", "type": "hello" }
\`\`\`

After that, one message per event:

| \`type\` | Fields | Meaning |
| --- | --- | --- |
| \`schedulerChanged\` | \`what\` | The configured scheduler was edited (\`what\` says what) |
| \`nowEntryExpired\` | — | The now entry gave way to the next entry |
| \`urlPictureStored\` | \`url\`, \`fileId\` | A url entry's picture was downloaded and stored |
| \`panelModeChanged\` | \`at\`, \`mode\`, \`onBattery\` | The panel is awake, asleep in the network, or asleep with the Wi-Fi off |
| \`levelRead\` | \`at\`, \`level\`, \`onBattery\` | The app read the battery's level |
| \`pictureDrawn\` | \`fileId\` | The panel drew a picture |
| \`wokenForChange\` | \`at\` | Magic packets went out for a changed scheduler |

Example — two events after the hello:

\`\`\`json
{ "type": "levelRead", "panelId": "3f9a1c0b2e", "at": 1765926000000, "level": 82, "onBattery": true }
{ "type": "pictureDrawn", "panelId": "3f9a1c0b2e", "fileId": "3f2a9c0d1e4b5a6c" }
\`\`\`
`,
    },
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
