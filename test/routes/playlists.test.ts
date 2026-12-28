import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '../../src/lib/context.js'
import type { PanelWithStatus, PlaylistView } from '../../src/lib/api-schemas.js'
import { createApp } from '../../src/server.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { setup } from '../helpers/panel-app.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
let app: ReturnType<typeof createApp>
beforeEach(() => {
  ;({ ctx, panel, cleanup } = setup())
  app = createApp(ctx)
})
afterEach(() => cleanup())

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const multipart = (method: string, path: string, field: string, value: unknown, picture: File) => {
  const form = new FormData()
  form.append(field, JSON.stringify(value))
  form.append('pictures', picture)
  return app.request(path, { method, body: form })
}
const read = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T
const png = async () => new File([new Uint8Array(await sharp({ create: { width: 64, height: 36, channels: 3, background: '#3a6' } }).png().toBuffer())], 'a.png', { type: 'image/png' })
const create = (name: string) => read<PlaylistView>(send('POST', '/api/playlists', { name }))
const url = (i: number) => ({ type: 'url', url: `https://example.com/${i}.jpg` })
const positionOf = async (id: number, of = panel) => (await read<PanelWithStatus>(app.request(`/api/panels/${of.id}`))).status.playlists.find((p) => p.id === id)!

describe('/api/playlists', () => {
  it('saves a playlist with its pictures in one step, and adds, changes and removes single entries', async () => {
    const playlist = await create('Kitchen')
    expect(playlist).toEqual({ id: playlist.id, name: 'Kitchen', orientation: 'landscape', entries: [] })
    const base = `/api/playlists/${playlist.id}`

    const saved = await read<PlaylistView>(multipart('PUT', base, 'playlist', { name: 'Kitchen', entries: [{ type: 'image', upload: 0 }, url(1)] }, await png()))
    const [first, second] = saved.entries
    expect(first).toMatchObject({ type: 'image', image: expect.any(String), picture: first!.image })
    expect(second).toMatchObject({ ...url(1), image: null, picture: null })
    expect((await read<{ playlists: PlaylistView[] }>(app.request('/api/playlists'))).playlists).toEqual([saved])

    // Saved again: the entries sent with their id are the same ones.
    const again = await read<PlaylistView>(send('PUT', base, { name: 'Hall', entries: [{ id: second!.id, ...url(2) }, { id: first!.id, type: 'image', image: first!.image }] }))
    expect(again).toMatchObject({ name: 'Hall', entries: [{ id: second!.id, ...url(2) }, { id: first!.id }] })

    const added = await multipart('POST', `${base}/entries`, 'entry', { type: 'image' }, await png())
    expect(added.status).toBe(201)
    const third = await read<{ id: number }>(added)
    const changed = await send('PUT', `${base}/entries/${third.id}`, url(3))
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ id: third.id, ...url(3), image: null })
    expect((await send('DELETE', `${base}/entries/${third.id}`)).status).toBe(204)
    expect((await send('DELETE', `${base}/entries/${third.id}`)).status).toBe(404)
    expect((await send('PUT', `${base}/entries/999`, url(3))).status).toBe(404)

    // The impossible ones: no picture, no name, a URL to nowhere, a kind the playlist does not take.
    expect((await send('PUT', base, { name: 'Kitchen', entries: [{ type: 'image', image: null }] })).status).toBe(422)
    expect((await send('PUT', base, { entries: [] })).status).toBe(422)
    expect((await send('POST', `${base}/entries`, { type: 'image' })).status).toBe(422)
    expect((await send('POST', `${base}/entries`, { type: 'url', url: 'ftp://example.com/x' })).status).toBe(422)
    expect((await send('POST', `${base}/entries`, { type: 'wake', cron: '0 7 * * *' })).status).toBe(422)
    expect((await send('PUT', '/api/playlists/999', { name: 'X', entries: [] })).status).toBe(404)
  })

  it('has an orientation, kept by a save that leaves it out', async () => {
    const { id, orientation } = await read<PlaylistView>(send('POST', '/api/playlists', { name: 'Hall', orientation: 'portrait' }))
    expect(orientation).toBe('portrait')
    const put = (body: object) => send('PUT', `/api/playlists/${id}`, { name: 'Hall', entries: [], ...body })
    expect(await read(put({}))).toMatchObject({ orientation: 'portrait' })
    expect(await read(put({ orientation: 'landscape' }))).toMatchObject({ orientation: 'landscape' })
    expect((await read<{ playlists: PlaylistView[] }>(app.request('/api/playlists'))).playlists).toMatchObject([{ id, orientation: 'landscape' }])
    expect((await put({ orientation: 'upright' })).status).toBe(422)
  })

  it('refuses a name taken, ignoring case, on creating and on renaming', async () => {
    await create('Kitchen')
    expect((await send('POST', '/api/playlists', { name: 'kitchen' })).status).toBe(400)
    const hall = await create('Hall')
    expect((await send('PUT', `/api/playlists/${hall.id}`, { name: 'KITCHEN', entries: [] })).status).toBe(400)
  })

  it('randomizes a playlist, keeping its entries and the panel at its picture', async () => {
    const { id } = await create('Kitchen')
    const saved = await read<PlaylistView>(send('PUT', `/api/playlists/${id}`, { name: 'Kitchen', entries: [1, 2, 3, 4].map(url) }))
    await send('POST', `/api/panels/${panel.id}/playlists/${id}/step`, { by: 1 })
    const ids = saved.entries.map((e) => e.id)
    let changed = false
    for (let i = 0; i < 20; i++) {
      const shuffled = await read<PlaylistView>(send('POST', `/api/playlists/${id}/shuffle`))
      expect(shuffled.entries.map((e) => e.id).sort()).toEqual([...ids].sort())
      if (shuffled.entries.map((e) => e.id).join() !== ids.join()) changed = true
      expect(shuffled.entries[(await positionOf(id)).active!]!.id).toBe(ids[1])
    }
    expect(changed).toBe(true)
    expect((await send('POST', '/api/playlists/999/shuffle')).status).toBe(404)
  })

  it('moves one panel forward and back, wrapping around, and no other', async () => {
    const other = ctx.panels.add({ name: 'Hall', host: '127.0.0.2', pin: null })
    const { id } = await create('Kitchen')
    expect(await positionOf(id)).toEqual({ id, active: null, cursor: 0, lastTakenAt: null, skipped: [], random: false, order: [], next: null })
    await send('PUT', `/api/playlists/${id}`, { name: 'Kitchen', entries: [1, 2, 3].map(url) })
    const path = `/api/panels/${panel.id}/playlists/${id}/step`
    const step = (by: number) => read(send('POST', path, { by }))
    expect(await step(1)).toMatchObject({ active: 1, cursor: 1, lastTakenAt: null, next: url(2) })
    expect(await step(1)).toMatchObject({ active: 2 })
    expect(await step(1)).toMatchObject({ active: 0 })
    expect(await step(-1)).toMatchObject({ active: 2 })
    expect(await positionOf(id)).toMatchObject({ active: 2 })
    expect(await positionOf(id, other)).toMatchObject({ active: 0 })
    const { playlists } = await read<{ playlists: PlaylistView[] }>(app.request('/api/playlists'))
    const ids = playlists[0]!.entries.map((e) => e.id)
    const skip = (entry: number, on?: boolean) => send('POST', path.replace(/step$/, 'skip'), { entry, skip: on })
    expect(await read(skip(ids[2]!))).toMatchObject({ skipped: [ids[2]], next: url(1) })
    expect(await read(skip(ids[0]!))).toMatchObject({ skipped: [ids[2], ids[0]], next: url(2) })
    expect((await skip(ids[1]!)).status).toBe(400) // the last one left
    expect(await read(skip(ids[2]!, false))).toMatchObject({ skipped: [ids[0]], next: url(3) })
    expect(await positionOf(id, other)).toMatchObject({ active: 0 })
    expect((await skip(999)).status).toBe(404)
    const order = (random: unknown) => send('POST', path.replace(/step$/, 'order'), { random })
    const shown = async (of = panel) => positionOf(id, of).then((p) => p.order[p.active!])
    const before = await shown()
    const random = await read<{ random: boolean; order: number[] }>(order(true))
    expect(random.random).toBe(true)
    expect([...random.order].sort((a, b) => a - b)).toEqual(ids)
    expect(await shown()).toBe(before)
    expect(await positionOf(id, other)).toMatchObject({ random: false, order: ids })
    expect(await read(order(false))).toMatchObject({ random: false, order: ids })
    expect(await shown()).toBe(before)
    expect((await order('yes')).status).toBe(422)
    expect((await send('POST', path, { by: 2 })).status).toBe(422)
    expect((await send('POST', `/api/panels/${panel.id}/playlists/999/step`, { by: 1 })).status).toBe(404)
    expect((await send('POST', `/api/panels/nope/playlists/${id}/step`, { by: 1 })).status).toBe(404)
  })

  it('is picked by a scheduler entry, which picks none once it is removed', async () => {
    const { id } = await create('Kitchen')
    const entries = `/api/panels/${panel.id}/scheduler/entries`
    expect((await send('POST', entries, { type: 'playlist', cron: '0 7 * * *' })).status).toBe(400) // none picked
    expect((await send('POST', entries, { type: 'playlist', cron: '0 7 * * *', playlist: 999 })).status).toBe(400)
    const entry = await read<{ id: number }>(send('POST', entries, { type: 'playlist', cron: '0 7 * * *', playlist: id }))
    expect((await send('DELETE', `/api/playlists/${id}`)).status).toBe(204)
    expect(ctx.schedulers.get(panel.id).entries.find((e) => e.id === entry.id)).toMatchObject({ type: 'playlist', playlist: null })
  })

  it('previews its pictures for no panel in particular, either way up', async () => {
    const { id } = await create('Kitchen')
    const entry = await read<{ picture: string }>(multipart('POST', `/api/playlists/${id}/entries`, 'entry', { type: 'image' }, await png()))
    const size = async (res: Response) => {
      expect(res.status).toBe(200)
      const { width, height } = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
      return [width, height]
    }
    expect(await size(await app.request(`/api/playlists/preview/${entry.picture}?w=160`))).toEqual([160, 90])
    const form = new FormData()
    form.append('file', await png())
    form.append('w', '90')
    form.append('orientation', 'portrait')
    expect(await size(await app.request('/api/playlists/preview', { method: 'POST', body: form }))).toEqual([90, 160])
    expect((await app.request('/api/playlists/preview/0000000000000000')).status).toBe(404)
    expect((await app.request(`/api/playlists/originals/${entry.picture}`)).headers.get('Content-Type')).toBe('image/png')
  })

  it('caches stored previews: a strong ETag, and a long cache only for the current version', async () => {
    const { id } = await create('Kitchen')
    const entry = await read<{ picture: string }>(multipart('POST', `/api/playlists/${id}/entries`, 'entry', { type: 'image' }, await png()))
    const { pipelineVersion } = (await (await app.request('/api/settings')).json()) as { pipelineVersion: string }
    const url = `/api/playlists/preview/${entry.picture}?w=200`
    const current = `${url}&v=${pipelineVersion}`

    const first = await app.request(current)
    expect(first.status).toBe(200)
    expect(first.headers.get('Content-Type')).toBe('image/jpeg')
    expect(first.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable')
    const etag = first.headers.get('ETag')
    expect(etag).toMatch(/^".+"$/)
    const firstBody = Buffer.from(await first.arrayBuffer())

    // The same URL with a matching If-None-Match is a 304 before any work, no body.
    const revalidated = await app.request(current, { headers: { 'If-None-Match': etag! } })
    expect(revalidated.status).toBe(304)
    expect(await revalidated.text()).toBe('')
    expect(revalidated.headers.get('ETag')).toBe(etag)

    // Without the version, and with an old one, the server does not promise a year: it revalidates, and the old version is a different entry, so it cannot 304 to current bytes.
    for (const stale of [url, `${url}&v=0`]) {
      const res = await app.request(stale)
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache')
      expect(res.headers.get('ETag')).not.toBe(etag)
      expect(Buffer.from(await res.arrayBuffer())).toEqual(firstBody)
    }

    // A different width is a different entry.
    const wider = await app.request(`/api/playlists/preview/${entry.picture}?w=320&v=${pipelineVersion}`)
    expect(wider.headers.get('ETag')).not.toBe(etag)
    expect((await sharp(Buffer.from(await wider.arrayBuffer())).metadata()).width).toBe(320)

    // An upload preview has no URL to cache.
    const form = new FormData()
    form.append('file', await png())
    form.append('w', '64')
    const posted = await app.request('/api/playlists/preview', { method: 'POST', body: form })
    expect(posted.status).toBe(200)
    expect(posted.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
