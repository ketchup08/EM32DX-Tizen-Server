import { z } from '@hono/zod-openapi'
import type { NewPicture } from '../lib/panel-app/pictures/library.js'

/* The routes' request bodies, JSON or multipart with new pictures: shared by the panels' and the playlists'. */

/** A JSON answer, for the API docs. */
export const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { 'application/json': { schema } } })

/** A body that is JSON, or multipart with the JSON in `field` and new pictures as `pictures` files. */
export const withPictures = <T extends z.ZodType>(schema: T, field: string, what: string) => ({
  // Not "required": with it, every declared body validator runs, whatever the request's content type.
  content: {
    'application/json': { schema },
    'multipart/form-data': {
      schema: z.object({
        [field]: z.string().openapi({ description: `${what} as JSON` }),
        pictures: z.any().optional().openapi({ type: 'array', items: { type: 'string', format: 'binary' } }),
      }),
    },
  },
})

type BodyContext = { req: { header: (name: string) => string | undefined; json: () => Promise<unknown>; formData: () => Promise<FormData> } }

/** The JSON of a request (as is, or from the multipart field `field`) and the pictures sent with it. */
export async function readBody(
  c: BodyContext,
  field: string,
): Promise<{ raw: unknown; pictures: NewPicture[] } | { failed: { error: string; issues: unknown[] }; status: 400 | 422 }> {
  if (!(c.req.header('content-type') ?? '').startsWith('multipart/form-data')) {
    try {
      return { raw: await c.req.json(), pictures: [] }
    } catch {
      return { failed: { error: 'Invalid input', issues: [{ path: [], message: 'not JSON' }] }, status: 422 }
    }
  }
  const form = await c.req.formData()
  let raw: unknown
  try {
    raw = JSON.parse(String(form.get(field) ?? ''))
  } catch {
    return { failed: { error: 'Invalid input', issues: [{ path: [field], message: 'not JSON' }] }, status: 422 }
  }
  const pictures: NewPicture[] = []
  for (const file of form.getAll('pictures')) {
    if (!(file instanceof File)) return { failed: { error: 'send the pictures as files in the form field "pictures"', issues: [] }, status: 400 }
    pictures.push({ data: new Uint8Array(await file.arrayBuffer()), title: file.name })
  }
  return { raw, pictures }
}

/** One picture sent with an entry that names none: it is the entry's. */
export function oneUpload(raw: unknown, pictures: NewPicture[]): unknown {
  if (pictures.length !== 1 || !raw || typeof raw !== 'object') return raw
  const e = raw as { image?: unknown; upload?: unknown }
  return e.image || (e.upload !== undefined && e.upload !== null) ? raw : { ...e, upload: 0 }
}
