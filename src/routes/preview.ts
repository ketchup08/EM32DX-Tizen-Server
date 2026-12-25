import { z } from '@hono/zod-openapi'
import { type RenderOptions, requestOptionsSchema, type Target } from '../lib/panel-app/render/index.js'

/* What the previews of a panel's pictures and of the playlists' share: how one is asked for, and its answer. */

/** How a preview is made (query parameters, or form fields next to the file): render options, and the width. */
export const PreviewOptions = z.object({
  options: z.string().optional().openapi({
    description: "Render options as JSON (RenderOptions), over the panel's own: how the picture is shown, as an entry's options say",
    example: '{"layout":{"type":"mat","mat":{"colour":"cream","margin":20}}}',
  }),
  w: z.coerce.number().int().min(16).max(1280).default(480).openapi({ description: "The preview's width in pixels", example: 480 }),
  target: z.enum(['view', 'panel']).default('view').openapi({
    description: "view: as the web UI shows it, in the picture's own colours; panel: as the panel gets it (graded for its inks, the room's lift), for checking",
    example: 'view',
  }),
})
export const JPEG = { description: 'The preview, as a JPEG', content: { 'image/jpeg': { schema: z.string().openapi({ type: 'string', format: 'binary' }) } } }
export const PREVIEW_HEADERS = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' }

/** A preview's options: their JSON, checked (any option may be given). */
export type PreviewRequest = { options: RenderOptions; w: number; target: Target }

export function previewOptions(fields: { options?: string | undefined; w: number; target: Target }): PreviewRequest | { issues: unknown[] } {
  let raw: unknown
  try {
    raw = JSON.parse(fields.options ?? '{}')
  } catch {
    return { issues: [{ path: ['options'], message: 'not JSON' }] }
  }
  const checked = requestOptionsSchema.safeParse(raw)
  if (!checked.success) return { issues: checked.error.issues.map((i) => ({ ...i, path: ['options', ...i.path] })) }
  return { options: checked.data, w: fields.w, target: fields.target }
}
