import { z } from '@hono/zod-openapi'
import { type RenderOptions, requestOptionsSchema, type Target } from '../lib/panel-app/render/index.js'
import { PIPELINE_REVISION } from '../lib/panel-app/pictures/render-specs.js'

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
  /**
   * The pipeline revision the preview was rendered with, as the client got it from
   * `/api/settings`. A URL with the current one is served from a long cache; one
   * without it, or with an old one, is revalidated every time, so a deploy never
   * serves a client that still asks for the old version bytes of a new render.
   */
  v: z.string().optional().openapi({ description: 'The pipeline revision (see `pipelineVersion` in settings)', example: '2' }),
})
export const JPEG = { description: 'The preview, as a JPEG', content: { 'image/jpeg': { schema: z.string().openapi({ type: 'string', format: 'binary' }) } } }

/** A preview's options: their JSON, checked (any option may be given), and the version the URL asked for. */
export type PreviewRequest = { options: RenderOptions; w: number; target: Target; v: string | null }

export function previewOptions(fields: { options?: string | undefined; w: number; target: Target; v?: string | null }): PreviewRequest | { issues: unknown[] } {
  let raw: unknown
  try {
    raw = JSON.parse(fields.options ?? '{}')
  } catch {
    return { issues: [{ path: ['options'], message: 'not JSON' }] }
  }
  const checked = requestOptionsSchema.safeParse(raw)
  if (!checked.success) return { issues: checked.error.issues.map((i) => ({ ...i, path: ['options', ...i.path] })) }
  return { options: checked.data, w: fields.w, target: fields.target, v: fields.v ?? null }
}

/**
 * The headers of a preview: a strong ETag of its bytes, and a long-lived cache
 * only when the URL asked for the current revision — otherwise `no-cache`, so a
 * stale URL revalidates (and gets a 200 with the current bytes, not the old)
 * instead of being served from a cache that outlives a deploy.
 */
export function previewHeaders(etag: string | null, version: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'image/jpeg' }
  if (etag !== null) headers.ETag = etag
  headers['Cache-Control'] = etag !== null && version === String(PIPELINE_REVISION) ? 'private, max-age=31536000, immutable' : 'private, no-cache'
  return headers
}

/** A preview of an upload that is not stored (a POST): no URL to cache, so none. */
export const NEW_PREVIEW_HEADERS: Record<string, string> = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' }

/** Does the request's If-None-Match name our strong ETag (or `*`)? */
export function matchesIfNoneMatch(ifNoneMatch: string | null | undefined, etag: string | null): boolean {
  if (etag === null || ifNoneMatch == null) return false
  return ifNoneMatch.split(',').some((value) => value.trim() === etag)
}
