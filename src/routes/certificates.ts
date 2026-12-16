import { createRoute, z } from '@hono/zod-openapi'
import { CertificatesSchema as Certificates } from '../lib/api-schemas.js'
import type { Context } from '../lib/context.js'
import { createRouter, ErrorSchema } from '../lib/router.js'

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })
const tags = ['certificates']

const getCertificates = createRoute({
  method: 'get',
  path: '/',
  summary: 'List signing certificates',
  description: 'The signing certificates and which panels they cover.',
  tags,
  responses: { 200: json(Certificates, 'Certificates') },
})

const upload = createRoute({
  method: 'put',
  path: '/',
  summary: 'Upload new certificates',
  description: 'Send author.p12 and distributor.p12 from a Tizen Studio certificate profile, with the password.',
  tags,
  request: {
    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: z.object({
            author: z.any().openapi({ type: 'string', format: 'binary' }),
            distributor: z.any().openapi({ type: 'string', format: 'binary' }),
            password: z.string(),
            newAuthor: z.enum(['true', 'false']).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: json(Certificates, 'Stored'),
    400: json(ErrorSchema, 'Not possible'),
    409: json(ErrorSchema, 'A different author key than the stored one'),
  },
})

export function certificatesRoutes(ctx: Context) {
  const view = () => ctx.certs.view()

  return createRouter()
    .openapi(getCertificates, (c) => c.json(view(), 200))
    .openapi(upload, async (c) => {
      const form = await c.req.formData()
      const author = form.get('author')
      const distributor = form.get('distributor')
      const password = form.get('password')
      if (!(author instanceof File) || !(distributor instanceof File) || typeof password !== 'string') {
        return c.json({ error: 'send author, distributor (.p12 files) and password', issues: [] }, 400)
      }
      ctx.certs.importP12(
        new Uint8Array(await author.arrayBuffer()),
        new Uint8Array(await distributor.arrayBuffer()),
        password,
        form.get('newAuthor') === 'true',
      )
      return c.json(view(), 200)
    })
}
