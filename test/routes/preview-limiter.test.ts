import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '../../src/lib/context.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import type { PlaylistView } from '../../src/lib/api-schemas.js'
import { createApp } from '../../src/server.js'
import { render, type RenderOptions, type Target, type RenderValues } from '../../src/lib/panel-app/render/index.js'
import { setup, type AppTestOptions } from '../helpers/panel-app.js'

let ctx: Context
let panel: Panel
let cleanup: () => void = () => {}
let app: ReturnType<typeof createApp>

/** A fresh server with the given preview limiter/renderer, and its app. */
function mount(options: AppTestOptions) {
  cleanup()
  ;({ ctx, panel, cleanup } = setup(options))
  app = createApp(ctx)
}

beforeEach(() => mount({ previewLimits: { concurrency: 2, queue: 8 } }))
afterEach(() => cleanup())

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const read = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T
const multipart = (method: string, path: string, field: string, value: unknown, picture: File) => {
  const form = new FormData()
  form.append(field, JSON.stringify(value))
  form.append('pictures', picture)
  return app.request(path, { method, body: form })
}
/** A real, distinct picture: a new one each time, so every preview really renders. */
const png = async (seed: number) =>
  sharp({ create: { width: 320 + (seed % 7), height: 180, channels: 3, background: `#${(seed * 37 + 11).toString(16).padStart(6, '0')}` } }).png().toBuffer()
const file = (data: Uint8Array, name = 'a.png') => new File([new Uint8Array(data)], name, { type: 'image/png' })
/** POST a new picture to /api/playlists/preview (never cached, so it always renders). */
const previewNew = (data: Uint8Array, w = 320) => {
  const form = new FormData()
  form.append('file', file(data))
  form.append('w', String(w))
  return app.request('/api/playlists/preview', { method: 'POST', body: form })
}
/** A renderer that counts how many run at once and optionally takes `delayMs`. */
const counting = (delayMs: number, count: { active: number; peak: number }) => async (...args: Parameters<typeof render>) => {
  const [source, target, size, values] = args
  count.active += 1
  count.peak = Math.max(count.peak, count.active)
  try {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    return await render(source, target, size, values as RenderValues)
  } finally {
    count.active -= 1
  }
}

describe('preview concurrency', () => {
  it('bounds a burst: no 500, at most the limit rendering, the rest 200 or 503 + Retry-After', async () => {
    const count = { active: 0, peak: 0 }
    mount({ previewLimits: { concurrency: 2, queue: 2 }, render: counting(30, count) })

    const pictures = await Promise.all(Array.from({ length: 10 }, (_, i) => png(i)))
    const responses = await Promise.all(pictures.map((data) => previewNew(data)))

    expect(responses).toHaveLength(10)
    expect(responses.some((res) => res.status === 500)).toBe(false)
    expect(count.peak).toBe(2)
    expect(count.active).toBe(0)

    const ok = responses.filter((res) => res.status === 200)
    const busy = responses.filter((res) => res.status === 503)
    expect(ok.length + busy.length).toBe(10)
    expect(ok.length).toBeGreaterThan(0)
    expect(busy.length).toBeGreaterThan(0)
    for (const res of busy) expect(res.headers.get('retry-after')).toBe('2')
    // The ones that succeeded are real previews, not error pages.
    for (const res of ok) expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100)
  })

  it('503 + Retry-After when the queue is full, and the queued preview goes through when a slot frees', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let active = 0
    mount({
      previewLimits: { concurrency: 1, queue: 1 },
      render: async (...args: Parameters<typeof render>) => {
        const [source, target, size, values] = args
        active += 1
        try {
          await gate // hold the only slot until the test releases it
          return await render(source, target, size, values as RenderValues)
        } finally {
          active -= 1
        }
      },
    })

    const first = previewNew(await png(1))
    await new Promise((resolve) => setTimeout(resolve, 50)) // it has its slot and is gated
    const second = previewNew(await png(2))
    await new Promise((resolve) => setTimeout(resolve, 50)) // it is queued
    const third = previewNew(await png(3)) // queue full → 503, not 500

    const refused = await third
    expect(refused.status).toBe(503)
    expect(refused.headers.get('retry-after')).toBe('2')

    release()
    const [firstRes, secondRes] = await Promise.all([first, second])
    expect(firstRes.status).toBe(200)
    expect(secondRes.status).toBe(200)
    expect(active).toBe(0)
  })

  it('releases the slot when a render throws, so the next preview is not refused or stuck', async () => {
    let calls = 0
    mount({
      // No queue: if the throwing render kept its slot, the next would be refused.
      previewLimits: { concurrency: 1, queue: 0 },
      render: async (...args: Parameters<typeof render>) => {
        calls += 1
        if (calls === 1) throw new Error('the renderer failed on purpose')
        const [source, target, size, values] = args
        return await render(source, target, size, values as RenderValues)
      },
    })

    const failed = await previewNew(await png(10))
    expect(failed.status).toBe(500)
    expect(calls).toBe(1)

    const next = await previewNew(await png(11))
    expect(next.status).toBe(200)
    expect(calls).toBe(2)
  })

  it('serves a single stored preview and the originals as before', async () => {
    const playlist = await read<PlaylistView>(send('POST', '/api/playlists', { name: 'Single' }))
    const entry = await read<{ picture: string }>(
      multipart('POST', `/api/playlists/${playlist.id}/entries`, 'entry', { type: 'image' }, file(await png(77))),
    )

    const preview = await app.request(`/api/playlists/preview/${entry.picture}?w=160`)
    expect(preview.status).toBe(200)
    expect((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width).toBe(160)

    const original = await app.request(`/api/playlists/originals/${entry.picture}`)
    expect(original.status).toBe(200)
    expect(original.headers.get('Content-Type')).toBe('image/png')
    expect(Buffer.from(await original.arrayBuffer())).toEqual(await png(77))
  })
})