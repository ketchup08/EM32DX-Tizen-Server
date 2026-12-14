import { createRoute } from '@hono/zod-openapi'
import { SettingsSchema } from '../lib/api-schemas.js'
import type { Context } from '../lib/context.js'
import { createRouter } from '../lib/router.js'

const getSettings = createRoute({
  method: 'get',
  path: '/',
  summary: 'Server settings, as set in the environment',
  tags: ['settings'],
  responses: { 200: { description: 'Settings', content: { 'application/json': { schema: SettingsSchema } } } },
})

export function settingsRoutes(ctx: Context) {
  return createRouter().openapi(getSettings, (c) => c.json({ publicUrl: ctx.settings.publicUrl }, 200))
}
