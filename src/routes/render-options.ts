import { createRoute, z } from '@hono/zod-openapi'
import { RenderOptionInfoSchema } from '../lib/api-schemas.js'
import { RENDER_OPTIONS } from '../lib/panel-app/render/index.js'
import { createRouter } from '../lib/router.js'

const listOptions = createRoute({
  method: 'get',
  path: '/',
  summary: 'The render options: what panels, entries and previews may set',
  description:
    "Each option the render tasks declare, with its type, range, default and where it may be set. RenderOptions are overrides of these, by their keys' parts: " +
    '`layout.mat.colour` is `{ "layout": { "mat": { "colour": … } } }`.',
  tags: ['render'],
  responses: { 200: { description: 'The options, in pipeline order', content: { 'application/json': { schema: z.array(RenderOptionInfoSchema) } } } },
})

export function renderOptionsRoutes() {
  return createRouter().openapi(listOptions, (c) => c.json(RENDER_OPTIONS as z.infer<typeof RenderOptionInfoSchema>[], 200))
}
