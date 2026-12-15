import { OpenAPIHono, z } from '@hono/zod-openapi'
import type { Env } from 'hono'

export const ErrorSchema = z
  .object({
    error: z.string(),
    issues: z.array(z.any()),
  })
  .openapi('Error')

// defaultHook is not inherited by sub-apps mounted with app.route(),
// so every router must be created through this factory.
export function createRouter<E extends Env = Env>() {
  return new OpenAPIHono<E>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ error: 'Invalid input', issues: result.error.issues }, 422)
      }
    },
  })
}
