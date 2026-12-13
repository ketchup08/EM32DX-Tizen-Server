import { Scalar } from '@scalar/hono-api-reference'
import { createRouter } from './lib/router.js'
import { helloRoutes } from './routes/hello.js'

export const app = createRouter()

app.route('/hello', helloRoutes)

app.doc31('/openapi.json', {
  openapi: '3.1.0',
  info: { title: 'EM32DX Tizen Server', version: '0.0.1' },
})

app.get('/docs', Scalar({ url: '/openapi.json', showDeveloperTools: 'never' }))

app.get('/', (c) => c.redirect('/docs'))
