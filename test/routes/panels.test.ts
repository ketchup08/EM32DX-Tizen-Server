import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { CODE_VERSION } from '../../src/lib/panel-app/package/packages.js'
import { createApp } from '../../src/server.js'
import { tempDir, testCertificates } from '../helpers/certs.js'
import { FakeClock } from '../helpers/fake-clock.js'

let ctx: Context
let app: ReturnType<typeof createApp>
let cleanup: () => void
/** The server's time: it only moves when a test moves it. */
let clock: FakeClock

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  clock = new FakeClock(Date.parse('2026-12-15T10:00:10Z'))
  ctx = createContext({ dataDir: tmp.dir, dbPath: ':memory:', env: { PUBLIC_URL: 'http://10.0.0.2:37291' }, app: { log: () => {}, clock } })
  app = createApp(ctx)
})
afterEach(() => cleanup())

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function addPanel(name = 'Hall') {
  const res = await post('/api/panels', { name, host: '10.0.0.5', pin: '1234' })
  expect(res.status).toBe(201)
  return ((await res.json()) as { panel: { id: string; pinSet: boolean } }).panel
}

it('includes the panel activity in the status', async () => {
  const panel = await addPanel()
  const body = (await (await app.request(`/api/panels/${panel.id}`)).json()) as {
    status: { activity: { phase: string; label: string; steps: unknown[] } }
  }
  // A fresh server has no activity yet; the web UI falls back to the persisted state.
  expect(body.status.activity).toMatchObject({ phase: 'idle', label: 'No activity yet', steps: [] })
})

describe('/api/panels', () => {
  it('adds, lists, changes and removes panels without ever returning the PIN', async () => {
    const panel = await addPanel()
    expect(panel.pinSet).toBe(true)
    const list = await (await app.request('/api/panels')).json()
    expect(JSON.stringify(list)).not.toContain('1234')
    const put = await app.request(`/api/panels/${panel.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hall 2', host: '10.0.0.6' }),
    })
    expect(((await put.json()) as { panel: { name: string; pinSet: boolean } }).panel).toMatchObject({ name: 'Hall 2', pinSet: true })
    expect((await app.request(`/api/panels/${panel.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await app.request(`/api/panels/${panel.id}`)).status).toBe(404)
  })

  it("keeps the panel's render options, and refuses an entry's", async () => {
    const panel = await addPanel()
    const put = (body: object) =>
      app.request(`/api/panels/${panel.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hall', host: '10.0.0.5', ...body }),
      })
    type Body = { panel: { options: unknown } }
    expect(((await (await app.request(`/api/panels/${panel.id}`)).json()) as Body).panel.options).toEqual({})
    expect(((await (await put({ options: { lift: { roomLux: 28 } } })).json()) as Body).panel.options).toEqual({ lift: { roomLux: 28 } })
    expect(((await (await put({})).json()) as Body).panel.options).toEqual({ lift: { roomLux: 28 } }) // left out: kept
    expect((await put({ options: { layout: { type: 'fill' } } })).status).toBe(422) // how a picture is shown is the entry's
    expect((await put({ options: { lift: { roomLux: -1 } } })).status).toBe(422)
  })

  it('answers 400 for an impossible value and 422 for a malformed body', async () => {
    const bad = await post('/api/panels', { name: 'Other', host: 'bad host!' })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toContain('invalid panel address')
    expect((await post('/api/panels', { name: 'x' })).status).toBe(422)
  })

  it('shows the rotation as unknown at first and refuses one the EM32DX cannot be set to', async () => {
    const panel = await addPanel()
    const body = (await (await app.request(`/api/panels/${panel.id}`)).json()) as { panel: { rotation: unknown } }
    expect(body.panel.rotation).toBeNull()
    const res = await app.request(`/api/panels/${panel.id}/rotation`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotation: 90 }),
    })
    expect(res.status).toBe(422)
  })

  it('sets the scheduler, in order, and refuses an impossible one', async () => {
    const panel = await addPanel()
    const plain = { image: null, url: null, playlist: null, options: {}, setAt: null, takenAt: null }
    const scheduler = {
      standby: 'wifi',
      entries: [
        { type: 'wake', cron: '0 7 * * 1-5', ...plain },
        { type: 'wake', cron: '0 */4 * * *', ...plain },
        { type: 'wake', cron: '30 9 * * 0,6', ...plain },
      ],
    }
    const put = (body: unknown) =>
      app.request(`/api/panels/${panel.id}/scheduler`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const before = (await (await app.request(`/api/panels/${panel.id}`)).json()) as { status: { scheduler: unknown } }
    expect(before.status.scheduler).toEqual({ standby: 'deep', entries: [{ id: expect.any(Number), type: 'wake', cron: '0 7 * * *', ...plain }] })

    const res = await put(scheduler)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: { scheduler: unknown; schedulerPending: boolean; nextImageAt: string | null } }
    expect(body.status).toMatchObject({ scheduler, schedulerPending: false })
    expect(body.status.nextImageAt).toBeNull() // only wake entries
    expect((await put({ ...scheduler, entries: [] })).status).toBe(200)
    expect((await put({ ...scheduler, standby: 'nap' })).status).toBe(422)
    expect((await put({ ...scheduler, entries: [{ type: 'wake', cron: '0 7 * *' }] })).status).toBe(422)
    expect((await put({ ...scheduler, entries: [{ type: 'image', cron: '0 7 * * *', image: null }] })).status).toBe(422)
    expect((await put({ ...scheduler, entries: [{ type: 'now' }] })).status).toBe(422) // a now entry without a picture
    const shownAs = (p: object) => put({ ...scheduler, entries: [{ type: 'wake', cron: '0 7 * * *', ...p }] })
    expect((await shownAs({ options: { layout: { type: 'stretch' } } })).status).toBe(422)
    expect((await shownAs({ options: { layout: { mat: { margin: 101 } } } })).status).toBe(422)
    expect((await shownAs({ options: { layout: { mat: { colour: 'pink' } } } })).status).toBe(422)
    expect((await shownAs({ options: { jpeg: { quality: 80 } } })).status).toBe(422) // a panel option, not an entry's
    expect((await shownAs({ options: { layout: { mat: { margin: 5 } } } })).status).toBe(200) // the rest defaults
  })

  it('saves the scheduler with its new pictures in one step, and serves them', async () => {
    const panel = await addPanel()
    const send = (scheduler: unknown, ...pictures: File[]) => {
      const form = new FormData()
      form.append('scheduler', typeof scheduler === 'string' ? scheduler : JSON.stringify(scheduler))
      for (const p of pictures) form.append('pictures', p)
      return app.request(`/api/panels/${panel.id}/scheduler`, { method: 'PUT', body: form })
    }
    const png = new File([await sharp({ create: { width: 40, height: 30, channels: 3, background: '#08f' } }).png().toBuffer()], 'morning.png', { type: 'image/png' })
    const jpegData = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#f80' } }).jpeg().toBuffer()
    const jpeg = new File([jpegData], 'evening.png', { type: 'image/png' }) // named wrong: the bytes count

    const res = await send(
      {
        standby: 'deep',
        entries: [
          { type: 'image', cron: '0 7 * * *', upload: 0 },
          { type: 'image', cron: '0 19 * * *', upload: 1, options: { layout: { type: 'mat', mat: { colour: 'cream', margin: 30 } } } },
          { type: 'now', upload: 1, options: { layout: { type: 'fill' } } },
        ],
      },
      png,
      jpeg,
    )
    expect(res.status).toBe(200)
    type Body = {
      status: {
        scheduler: { entries: { type: string; image: string; options: unknown }[] }
        schedulerImages: { fileId: string; fileName: string; title: string; mime: string }[]
      }
    }
    const { status } = (await res.json()) as Body
    const images = status.scheduler.entries.map((e) => status.schedulerImages.find((i) => i.fileId === e.image)!)
    expect(images).toMatchObject([
      { title: 'morning.png', mime: 'image/png' },
      { title: 'evening.png', mime: 'image/jpeg' },
      { title: 'evening.png' }, // the now entry shows it too
    ])
    expect(status.scheduler.entries[1]).toMatchObject({ options: { layout: { type: 'mat', mat: { colour: 'cream', margin: 30 } } } })
    expect(status.scheduler.entries[2]).toMatchObject({ type: 'now', image: images[1]!.fileId, options: { layout: { type: 'fill' } } })
    const served = await app.request(`/api/panels/${panel.id}/images/${images[1]!.fileName}`)
    expect(served.headers.get('Content-Type')).toBe('image/jpeg')
    expect(Buffer.from(await served.arrayBuffer())).toEqual(jpegData)
    expect((await app.request(`/api/panels/${panel.id}/images/other.jpg`)).status).toBe(404)

    // Previews, as the panel's screen shows them.
    const preview = await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?${new URLSearchParams({ options: '{"layout":{"type":"mat","mat":{"colour":"black","margin":10}}}', w: '256' })}`)
    expect(preview.headers.get('Content-Type')).toBe('image/jpeg')
    expect(await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).toMatchObject({ width: 256, height: 144 })
    const raw = await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?w=256&target=panel`)
    expect(raw.headers.get('Content-Type')).toBe('image/jpeg')
    const view = await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?w=256`)
    expect(Buffer.from(await raw.arrayBuffer())).not.toEqual(Buffer.from(await view.arrayBuffer())) // graded for the inks
    expect((await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?target=print`)).status).toBe(422)
    expect((await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?options=${encodeURIComponent('{"layout":{"type":"stretch"}}')}`)).status).toBe(422)
    expect((await app.request(`/api/panels/${panel.id}/preview/${images[1]!.fileId}?options={`)).status).toBe(422)
    expect((await app.request(`/api/panels/${panel.id}/preview/0123456789abcdef`)).status).toBe(404)
    const form = new FormData()
    form.append('file', png)
    form.append('options', '{"layout":{"type":"fill"}}')
    form.append('w', '128')
    const unsaved = await app.request(`/api/panels/${panel.id}/preview`, { method: 'POST', body: form })
    expect(await sharp(Buffer.from(await unsaved.arrayBuffer())).metadata()).toMatchObject({ width: 128, height: 72 })
    form.set('options', '{"layout":{"mat":{"margin":500}}}')
    const impossible = await app.request(`/api/panels/${panel.id}/preview`, { method: 'POST', body: form })
    expect(impossible.status).toBe(422)
    expect(await impossible.json()).toMatchObject({ issues: [{ path: ['options', 'layout', 'mat', 'margin'] }] })
    const noFile = new FormData()
    noFile.append('w', '128')
    expect((await app.request(`/api/panels/${panel.id}/preview`, { method: 'POST', body: noFile })).status).toBe(422)

    // A single picture, and the stored ones kept by their file id.
    const kept = { type: 'image', cron: '0 7 * * *', image: images[0]!.fileId }
    expect((await send({ standby: 'deep', entries: [kept, { type: 'image', cron: '0 9 * * *', upload: 0 }] }, jpeg)).status).toBe(200)

    expect((await send('{', png)).status).toBe(422)
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', upload: 1 }] }, png)).status).toBe(400)
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', image: 'nope' }] })).status).toBe(400)
    const gif = new File([Buffer.from('GIF89a')], 'x.gif', { type: 'image/gif' })
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', upload: 0 }] }, gif)).status).toBe(400)
  }, 20_000) // renders several previews: slow on a busy runner

  it('adds, changes and removes single entries, with a picture sent along', async () => {
    const panel = await addPanel()
    const base = `/api/panels/${panel.id}/scheduler/entries`
    const json = (method: string, path: string, body: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const multipart = (method: string, path: string, entry: unknown, picture?: File) => {
      const form = new FormData()
      form.append('entry', JSON.stringify(entry))
      if (picture) form.append('pictures', picture)
      return app.request(path, { method, body: form })
    }
    const scheduler = async () =>
      ((await (await app.request(`/api/panels/${panel.id}`)).json()) as { status: { scheduler: { entries: { id: number; type: string; cron: string | null; image: string | null }[] } } })
        .status.scheduler.entries
    const png = new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'sunset.png', { type: 'image/png' })

    // A now entry with its picture: a lone picture is the entry's.
    const res = await multipart('POST', base, { type: 'now' }, png)
    expect(res.status).toBe(201)
    const now = (await res.json()) as { id: number; type: string; image: string; setAt: string }
    expect(now).toMatchObject({ type: 'now', cron: null, setAt: expect.any(String) })
    const added = (await (await json('POST', base, { type: 'image', cron: '0 19 * * *', image: now.image })).json()) as { id: number }
    expect((await scheduler()).map((e) => e.type)).toEqual(['wake', 'now', 'image'])

    const changed = await json('PUT', `${base}/${added.id}`, { type: 'wake', cron: '0 20 * * *' })
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ id: added.id, type: 'wake', cron: '0 20 * * *', image: null })

    expect((await app.request(`${base}/${now.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await scheduler()).map((e) => e.type)).toEqual(['wake', 'wake'])
    expect((await app.request(`${base}/${now.id}`, { method: 'DELETE' })).status).toBe(404)
    expect((await json('PUT', `${base}/${now.id}`, { type: 'wake', cron: '0 7 * * *' })).status).toBe(404)
    expect((await json('POST', base, { type: 'now' })).status).toBe(422) // no picture
    expect((await json('POST', base, { type: 'image', image: now.image })).status).toBe(422) // no time
    expect((await json('POST', base, { type: 'now', image: 'nope' })).status).toBe(400) // not a stored picture
    expect((await json('POST', '/api/panels/nope/scheduler/entries', { type: 'wake', cron: '0 7 * * *' })).status).toBe(404)
  })

  it('saves a playlist with its pictures in one step, and adds, changes and removes single entries', async () => {
    const panel = await addPanel()
    const created = await app.request(`/api/panels/${panel.id}/playlists`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Kitchen' }) })
    expect(created.status).toBe(201)
    const playlist = (await created.json()) as { id: number; name: string; entries: unknown[] }
    expect(playlist).toMatchObject({ name: 'Kitchen', entries: [] })
    const base = `/api/panels/${panel.id}/playlists/${playlist.id}`
    const json = (method: string, path: string, body: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const multipart = (method: string, path: string, field: string, entry: unknown, picture?: File) => {
      const form = new FormData()
      form.append(field, JSON.stringify(entry))
      if (picture) form.append('pictures', picture)
      return app.request(path, { method, body: form })
    }
    const png = new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'a.png', { type: 'image/png' })
    type PlaylistBody = {
      id: number
      name: string
      entries: { id: number; type: string; image: string | null; url: string | null }[]
      next: { entry: { id: number }; picture: string | null }[]
      cursor: number
      lastTakenAt: string | null
    }

    // The whole playlist, with a new picture in the same request: the first entry shows it.
    const saved = (await multipart('PUT', base, 'playlist', { name: 'Kitchen', entries: [{ type: 'image', upload: 0 }, { type: 'url', url: 'https://example.com/b.jpg' }] }, png)).json() as Promise<PlaylistBody>
    const whole = await saved
    expect(whole.entries).toMatchObject([
      { type: 'image', image: expect.any(String) },
      { type: 'url', url: 'https://example.com/b.jpg', image: null },
    ])
    expect(whole.next).toHaveLength(2) // the next few pictures, starting at the cursor
    expect(whole.cursor).toBe(0)
    expect(whole.lastTakenAt).toBeNull() // nothing taken yet since the save

    // Reading it back among the panel's playlists: the same shape, with as many next pictures as asked for.
    const { playlists } = (await (await app.request(`/api/panels/${panel.id}/playlists?count=1`)).json()) as { playlists: PlaylistBody[] }
    expect(playlists).toHaveLength(1)
    expect(playlists[0]!.entries.map((e) => e.type)).toEqual(['image', 'url'])
    expect(playlists[0]!.next).toHaveLength(1)

    // Single entries: added at the end with a picture sent along, changed in their place, removed.
    const added = await multipart('POST', `${base}/entries`, 'entry', { type: 'image', upload: 0 }, png)
    expect(added.status).toBe(201)
    const third = (await added.json()) as { id: number; image: string }
    expect(third.image).toEqual(expect.any(String))
    const changed = await json('PUT', `${base}/entries/${third.id}`, { type: 'url', url: 'https://example.com/c.jpg' })
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ id: third.id, type: 'url', url: 'https://example.com/c.jpg', image: null })
    expect((await app.request(`${base}/entries/${third.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await app.request(`${base}/entries/${third.id}`, { method: 'DELETE' })).status).toBe(404)
    expect((await json('PUT', `${base}/entries/999`, { type: 'url', url: 'https://example.com/c.jpg' })).status).toBe(404)

    // The impossible ones: no picture, a URL to nowhere, a kind the playlist does not take.
    expect((await json('PUT', base, { name: 'Kitchen', entries: [{ type: 'image', image: null }] })).status).toBe(422)
    expect((await json('PUT', base, { entries: [] })).status).toBe(422) // no name
    expect((await json('POST', `${base}/entries`, { type: 'image' })).status).toBe(422) // no picture at all
    expect((await json('POST', `${base}/entries`, { type: 'url', url: 'ftp://example.com/x' })).status).toBe(422)
    expect((await json('POST', `${base}/entries`, { type: 'wake', cron: '0 7 * * *' })).status).toBe(422) // not a picture kind
    expect((await app.request('/api/panels/nope/playlists')).status).toBe(404)
    expect((await json('PUT', `/api/panels/${panel.id}/playlists/999`, { name: 'X', entries: [] })).status).toBe(404)
  })

  it('randomizes a playlist on the server, keeping its entries and starting its rotation over', async () => {
    const panel = await addPanel()
    const created = await app.request(`/api/panels/${panel.id}/playlists`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Kitchen' }) })
    expect(created.status).toBe(201)
    const playlist = (await created.json()) as { id: number }
    const base = `/api/panels/${panel.id}/playlists/${playlist.id}`
    for (const i of [1, 2, 3, 4]) {
      const added = await app.request(`${base}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'url', url: `https://example.com/${i}.jpg` }) })
      expect(added.status).toBe(201)
    }
    type PlaylistBody = {
      id: number
      name: string
      entries: { id: number; type: string; image: string | null; url: string | null }[]
      next: { entry: { id: number }; picture: string | null }[]
      cursor: number
      lastTakenAt: string | null
    }
    const read = async () => ((await (await app.request(`/api/panels/${panel.id}/playlists?count=1`)).json()) as { playlists: PlaylistBody[] }).playlists[0]!

    const before = await read()
    expect(before.entries.map((e) => e.url)).toEqual(['https://example.com/1.jpg', 'https://example.com/2.jpg', 'https://example.com/3.jpg', 'https://example.com/4.jpg'])

    // Move the rotation somewhere, so the test can see it start over.
    ctx.db.$client.prepare('update panel_playlists set cursor = 2, taken_at = ? where id = ?').run(Date.now(), playlist.id)
    expect((await read()).cursor).toBe(2)

    const shuffled = (await (await app.request(`${base}/shuffle`, { method: 'POST' })).json()) as PlaylistBody
    expect(shuffled.entries.map((e) => e.id).sort()).toEqual(before.entries.map((e) => e.id).sort()) // every entry, same ids
    expect(shuffled.cursor).toBe(0)
    expect(shuffled.lastTakenAt).toBeNull()
    expect(shuffled.next[0]!.entry.id).toBe(shuffled.entries[0]!.id) // the rotation starts at the new first

    // It is a random order, not the old one: more shuffles eventually leave it.
    const oldOrder = before.entries.map((e) => e.id).join(',')
    let changed = false
    for (let i = 0; i < 20 && !changed; i++) {
      const res = await app.request(`${base}/shuffle`, { method: 'POST' })
      expect(res.status).toBe(200)
      if (((await res.json()) as PlaylistBody).entries.map((e) => e.id).join(',') !== oldOrder) changed = true
    }
    expect(changed).toBe(true)

    // Another panel's playlist (or a gone one) is no playlist of this one.
    const other = await addPanel('Other room')
    expect((await app.request(`/api/panels/${other.id}/playlists/${playlist.id}/shuffle`, { method: 'POST' })).status).toBe(404)
    expect((await app.request(`/api/panels/${panel.id}/playlists/999/shuffle`, { method: 'POST' })).status).toBe(404)

    // A single-entry playlist has nothing to reorder, and still starts over.
    const single = (await (
      await app.request(`/api/panels/${panel.id}/playlists`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'One' }) })
    ).json()) as { id: number }
    await app.request(`/api/panels/${panel.id}/playlists/${single.id}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'url', url: 'https://example.com/only.jpg' }) })
    ctx.db.$client.prepare('update panel_playlists set cursor = 0, taken_at = ? where id = ?').run(Date.now(), single.id)
    const one = (await (await app.request(`/api/panels/${panel.id}/playlists/${single.id}/shuffle`, { method: 'POST' })).json()) as PlaylistBody
    expect(one.entries.map((e) => e.url)).toEqual(['https://example.com/only.jpg'])
    expect(one.cursor).toBe(0)
  })

  it('shows which picture a playlist shows, picks it on save, and steps it forward and back', async () => {
    const panel = await addPanel()
    const json = (method: string, path: string, body: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const playlist = (await (await json('POST', `/api/panels/${panel.id}/playlists`, { name: 'Kitchen' })).json()) as { id: number; active: number | null }
    expect(playlist.active).toBeNull() // empty: nothing to show
    const base = `/api/panels/${panel.id}/playlists/${playlist.id}`
    type PlaylistBody = { entries: { id: number; url: string | null }[]; next: { entry: { id: number } }[]; active: number | null; cursor: number; lastTakenAt: string | null }
    const entries = [1, 2, 3].map((i) => ({ type: 'url', url: `https://example.com/${i}.jpg` }))

    // Saved without `active`: the first. With it: that one, shown now and taken next.
    expect(((await (await json('PUT', base, { name: 'Kitchen', entries })).json()) as PlaylistBody).active).toBe(0)
    const saved = (await (await json('PUT', base, { name: 'Kitchen', entries, active: 2 })).json()) as PlaylistBody
    expect(saved).toMatchObject({ active: 2, cursor: 2, lastTakenAt: null })
    expect(saved.next[0]!.entry.id).toBe(saved.entries[2]!.id)
    expect((await json('PUT', base, { name: 'Kitchen', entries, active: 3 })).status).toBe(422) // not one of the entries
    expect((await json('PUT', base, { name: 'Kitchen', entries, active: -1 })).status).toBe(422)

    // After a take, the one shown is the one before the cursor.
    ctx.db.$client.prepare('update panel_playlists set cursor = 1, taken_at = ? where id = ?').run(new Date().toISOString(), playlist.id)
    const read = async () => ((await (await app.request(`/api/panels/${panel.id}/playlists`)).json()) as { playlists: PlaylistBody[] }).playlists[0]!
    expect((await read()).active).toBe(0)

    // Forward and back from there, wrapping around.
    const step = async (by: number) => (await (await json('POST', `${base}/step`, { by })).json()) as PlaylistBody
    expect(await step(1)).toMatchObject({ active: 1, cursor: 1, lastTakenAt: null })
    expect((await step(1)).active).toBe(2)
    expect((await step(1)).active).toBe(0)
    expect((await step(-1)).active).toBe(2)
    expect((await read()).active).toBe(2)

    expect((await json('POST', `${base}/step`, { by: 2 })).status).toBe(422)
    expect((await json('POST', `/api/panels/${panel.id}/playlists/999/step`, { by: 1 })).status).toBe(404)
  })

  it("keeps each panel's playlists to itself, with names unique per panel", async () => {
    const [a, b] = [await addPanel('Hall'), await addPanel('Kitchen')]
    const json = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const create = async (panelId: string, name: string) => (await (await json('POST', `/api/panels/${panelId}/playlists`, { name })).json()) as { id: number }
    const mine = await create(a.id, 'Kitchen')
    const theirs = await create(b.id, 'Kitchen') // the same name on another panel is fine
    await json('POST', `/api/panels/${b.id}/playlists/${theirs.id}/entries`, { type: 'url', url: 'https://example.com/b.jpg' })

    // Panel a cannot touch panel b's playlist, nor its entries: no such playlist.
    const other = `/api/panels/${a.id}/playlists/${theirs.id}`
    expect((await json('PUT', other, { name: 'Mine now', entries: [] })).status).toBe(404)
    expect((await json('POST', `${other}/entries`, { type: 'url', url: 'https://example.com/x.jpg' })).status).toBe(404)
    expect((await json('PUT', `${other}/entries/1`, { type: 'url', url: 'https://example.com/x.jpg' })).status).toBe(404)
    expect((await json('DELETE', `${other}/entries/1`)).status).toBe(404)
    expect((await json('DELETE', other)).status).toBe(404)
    expect(ctx.playlists.list(b.id)).toMatchObject([{ id: theirs.id, name: 'Kitchen' }])
    expect(ctx.playlists.entries(theirs)).toHaveLength(1)

    // A name taken on the same panel, ignoring case: refused (400), on creating and on renaming.
    expect((await json('POST', `/api/panels/${a.id}/playlists`, { name: 'kitchen' })).status).toBe(400)
    const second = await create(a.id, 'Hall')
    expect((await json('PUT', `/api/panels/${a.id}/playlists/${second.id}`, { name: 'KITCHEN', entries: [] })).status).toBe(400)

    // A scheduler entry picks only one of its own panel's playlists.
    const scheduler = (playlist: number) => json('PUT', `/api/panels/${a.id}/scheduler`, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 7 * * *', playlist }] })
    expect((await scheduler(theirs.id)).status).toBe(400)
    expect((await scheduler(second.id)).status).toBe(200)

    // The picked playlist removed: the entry picks none again (the panel's first).
    expect((await json('DELETE', `/api/panels/${a.id}/playlists/${second.id}`)).status).toBe(204)
    expect(ctx.schedulers.get(a.id).entries[0]).toMatchObject({ type: 'playlist', playlist: null })
    expect(ctx.playlists.list(a.id).map((p) => p.id)).toEqual([mine.id])
  })

})

describe('panel names as identities', () => {
  const put = (panelId: string, body: object) =>
    app.request(`/api/panels/${panelId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  it('refuses to create or rename to a name another panel has, ignoring case', async () => {
    await addPanel('Hall')
    await addPanel('Kitchen')

    const dup = await post('/api/panels', { name: ' hAll ', host: '10.0.0.9' })
    expect(dup.status).toBe(400)
    expect(((await dup.json()) as { error: string }).error).toContain('already named "hAll"')
    // Nothing was created by the refused add.
    expect(await (await app.request('/api/panels')).json()).toHaveLength(2)
  })

  it('keeps a renamed panel reachable under its old name, and refuses to reuse that name', async () => {
    const hall = await addPanel('Hall')
    const renamed = (await (await put(hall.id, { name: 'Living room', host: '10.0.0.5' })).json()) as { panel: { id: string; name: string } }
    expect(renamed.panel).toMatchObject({ id: hall.id, name: 'Living room' })

    // By name in the path, and through the explicit lookup.
    const byOld = await (await app.request('/api/panels/HALL')).json() as { panel: { id: string; name: string } }
    expect(byOld.panel).toMatchObject({ id: hall.id, name: 'Living room' })
    const byNew = await (await app.request('/api/panels/by-name/Living%20room')).json() as { panel: { id: string } }
    expect(byNew.panel.id).toBe(hall.id)
    expect((await app.request('/api/panels/by-name/room')).status).toBe(404)

    // The old name is kept as an alias, so nobody else may take it.
    expect((await post('/api/panels', { name: 'Hall', host: '10.0.0.9' })).status).toBe(400)
    const kitchen = await addPanel('Kitchen')
    expect((await put(kitchen.id, { name: 'Hall', host: '10.0.0.9' })).status).toBe(400)

    // A send/subresource addresses the panel by its new name, like by id.
    expect((await app.request('/api/panels/Living%20room/playlists')).status).toBe(200)
    expect((await app.request('/api/panels/Nope/playlists')).status).toBe(404)
  })

  it('allows a rename to its own older name and a case-only change of its own', async () => {
    const hall = await addPanel('Hall')
    await put(hall.id, { name: 'Living room', host: '10.0.0.5' })
    expect((await put(hall.id, { name: 'Hall', host: '10.0.0.5' })).status).toBe(200)
    expect((await (await app.request('/api/panels/Hall')).json()).panel.name).toBe('Hall')

    const other = await addPanel('Other')
    expect((await put(other.id, { name: 'hall', host: '10.0.0.6' })).status).toBe(400)
  })
})

describe('/p/<id>/panel (the panel’s app)', () => {
  it('serves the launcher, the logic and the answers for that panel only', async () => {
    const panel = await addPanel()
    expect((await app.request('/p/nope/panel/next')).status).toBe(404)
    expect((await app.request(`/p/${panel.id}/panel/app/sssp_config.xml`)).status).toBe(404)

    ctx.certs.save(testCertificates(['ABCDEFGHIJ12']))
    const sssp = await app.request(`/p/${panel.id}/panel/app/sssp_config.xml`)
    expect(sssp.status).toBe(200)
    expect(await sssp.text()).toContain('<ver>2.0.0</ver>')
    const wgt = await app.request(`/p/${panel.id}/panel/app/EM32DX.wgt`)
    expect(wgt.headers.get('Content-Type')).toBe('application/widget')

    const js = await app.request(`/p/${panel.id}/panel/app/app.js`)
    expect(js.headers.get('Cache-Control')).toBe('no-store')
    expect(await js.text()).toMatch(new RegExp(`^window.FRAME_CODE = "${CODE_VERSION}";`))

    const next = await app.request(`/p/${panel.id}/panel/next?reason=start&build=2.0.0&charging=true&battery=80&now=1765706400000&shown=`)
    expect(next.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(await next.json()).toMatchObject({ action: 'stay', wait_s: 10, code: CODE_VERSION })
    expect(ctx.states.get(panel.id)).toMatchObject({ active: true, battery: 80, charging: true, build: '2.0.0' })
  })

  it('resolves the panel by id, by name, and by the name the app sends', async () => {
    const hall = await addPanel('Hall')
    const living = await addPanel('Living room')
    const ask = (path: string) => app.request(path)
    const put = (panelId: string, body: object) =>
      app.request(`/api/panels/${panelId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

    // The id, the name in the path, and the name in the question each reach that panel.
    await ask(`/p/${hall.id}/panel/next?reason=start&battery=41`)
    await ask('/p/Hall/panel/next?reason=start&battery=42')
    await ask('/p/Living%20room/panel/next?reason=start&battery=43')
    expect(ctx.states.get(hall.id)).toMatchObject({ battery: 42 })
    expect(ctx.states.get(living.id)).toMatchObject({ battery: 43 })

    // A URL with no id falls back to the name the app gives it; without one, 404.
    await ask('/p/not-a-panel/panel/next?reason=start&name=Hall&battery=44')
    expect(ctx.states.get(hall.id)).toMatchObject({ battery: 44 })
    expect((await ask('/p/not-a-panel/panel/next?reason=start')).status).toBe(404)
    expect((await ask('/p/not-a-panel/panel/next?reason=start&name=Kitchen&battery=0')).status).toBe(404)

    // A rename keeps the old name resolvable for a device built on it.
    await put(hall.id, { name: 'Studio', host: '10.0.0.5' })
    await ask('/p/Hall/panel/next?reason=start&battery=51')
    expect(ctx.states.get(hall.id)).toMatchObject({ battery: 51 })
    await ask('/p/Studio/panel/next?reason=start&battery=52')
    expect(ctx.states.get(hall.id)).toMatchObject({ battery: 52 })
  })

  it('serves the picture the answer names', async () => {
    const panel = await addPanel()
    const answer = (await (await app.request(`/p/${panel.id}/panel/next?reason=start`)).json()) as { image: string }
    const res = await app.request(new URL(answer.image).pathname)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(await sharp(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ width: 2560, height: 1440 })
    expect((await app.request(`/p/${panel.id}/panel/images/other.jpg`)).status).toBe(404)
  })

  it('shows the playlist picture when its entry comes around, and keeps it when it does not', async () => {
    const panel = await addPanel()
    // Two different pictures (identical bytes would store as one picture).
    const pngOf = (background: string) => sharp({ create: { width: 40, height: 30, channels: 3, background } }).png().toBuffer()
    const form = new FormData()
    const playlist = ctx.playlists.create(panel.id, 'Playlist')
    form.append('playlist', JSON.stringify({ name: 'Playlist', entries: [{ type: 'image', upload: 0 }, { type: 'image', upload: 1 }] }))
    form.append('pictures', new File([await pngOf('#08f')], 'a.png', { type: 'image/png' }))
    form.append('pictures', new File([await pngOf('#f80')], 'b.png', { type: 'image/png' }))
    expect((await app.request(`/api/panels/${panel.id}/playlists/${playlist.id}`, { method: 'PUT', body: form })).status).toBe(200)
    const scheduler = await app.request(`/api/panels/${panel.id}/scheduler`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ standby: 'wifi', entries: [{ type: 'playlist', cron: '*/5 * * * *' }] }),
    })
    expect(scheduler.status).toBe(200)

    const ask = async (reason: string) => (await (await app.request(`/p/${panel.id}/panel/next?reason=${reason}`)).json()) as { image: string }
    const cursor = async () => ((await (await app.request(`/api/panels/${panel.id}/playlists`)).json()) as { playlists: { cursor: number }[] }).playlists[0]!.cursor

    // The panel's fresh start: the first picture (nothing taken yet); the cursor moves on.
    const first = await ask('start')
    expect((await app.request(new URL(first.image).pathname)).status).toBe(200)
    expect(await cursor()).toBe(1)

    // A poll before the entry comes again: no take, the picture and cursor stay.
    clock.set(Date.parse('2026-12-15T10:00:40Z'))
    await ask('poll')
    expect(await cursor()).toBe(1)

    // The playlist entry comes around (every 5 minutes, wider than the early window): the next picture, taken on a poll — not a wake.
    clock.set(Date.parse('2026-12-15T10:05:30Z'))
    const second = await ask('poll')
    expect(second.image).not.toEqual(first.image)
    expect(await cursor()).toBe(0)

    // The take leaves the scheduler alone: the playlist entry stays a playlist entry, no now entry is made.
    const status = (await (await app.request(`/api/panels/${panel.id}`)).json()) as {
      status: { scheduler: { entries: { type: string }[] } }
    }
    expect(status.status.scheduler.entries.some((e) => e.type === 'playlist')).toBe(true)
    expect(status.status.scheduler.entries.filter((e) => e.type === 'now')).toHaveLength(0)
  })

  it("downloads a url entry's picture when the panel asks, a different one every time it comes", async () => {
    // A server giving a new picture at every request.
    let served = 0
    const server = createServer(async (req, res) => {
      served++
      const png = await sharp({ create: { width: 16, height: 9, channels: 3, background: { r: served * 40, g: 0, b: 0 } } }).png().toBuffer()
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' }).end(png)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/picture`
      const panel = await addPanel()
      const put = await app.request(`/api/panels/${panel.id}/scheduler`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ standby: 'wifi', entries: [{ type: 'url', cron: '* * * * *', url }] }),
      })
      expect(put.status).toBe(200)
      const ask = async () => (await (await app.request(`/p/${panel.id}/panel/next?reason=wake&charging=false`)).json()) as { file_id: string; title: string }
      const first = await ask()
      expect(first.title).toBe(url)
      expect((await app.request(`/p/${panel.id}/panel/images/${first.file_id}.jpg`)).status).toBe(200)
      // Asked again in the same minute: nothing downloaded.
      const before = served
      expect((await ask()).file_id).toBe(first.file_id)
      expect(served).toBe(before)
      // The entry comes again the next minute: downloaded again, despite the server's max-age.
      await clock.advance(60_000)
      const second = await ask()
      expect(served).toBe(before + 1)
      expect(second.file_id.slice(0, 16)).not.toBe(first.file_id.slice(0, 16))
    } finally {
      server.close()
    }
  })

  it('takes reports sent as text/plain and keeps them per panel', async () => {
    const panel = await addPanel()
    const res = await app.request(`/p/${panel.id}/panel/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ event: 'shown', file_id: 'abc', build: '2.0.0' }),
    })
    expect(res.status).toBe(200)
    expect(ctx.states.get(panel.id).shown).toBe('abc')
    const events = (await (await app.request(`/api/panels/${panel.id}/events`)).json()) as { event: string }[]
    expect(events[0]).toMatchObject({ event: 'shown', data: { file_id: 'abc' } })
  })
})

describe('the API docs', () => {
  it('describe the previews, their options and their JPEG answer', async () => {
    const doc = (await (await app.request('/openapi.json')).json()) as { paths: Record<string, Record<string, any>> }
    const stored = doc.paths['/api/panels/{id}/preview/{fileId}']!.get
    expect(stored.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['id', 'fileId', 'options', 'w']))
    expect(Object.keys(stored.responses['200'].content)).toEqual(['image/jpeg'])
    const fresh = doc.paths['/api/panels/{id}/preview']!.post
    expect(Object.keys(fresh.requestBody.content['multipart/form-data'].schema.properties)).toEqual(
      expect.arrayContaining(['file', 'options', 'w']),
    )

  })

  it('list the render options, for the web UI to build its forms from', async () => {
    const res = await app.request('/api/render-options')
    expect(res.status).toBe(200)
    const options = (await res.json()) as { key: string }[]
    expect(options).toContainEqual(
      expect.objectContaining({
        key: 'layout.mat.colour',
        input: expect.objectContaining({ kind: 'choice', labels: expect.objectContaining({ cream: 'Cream' }) }),
        when: { key: 'layout.type', is: 'mat' },
      }),
    )
    expect(options).toContainEqual(
      expect.objectContaining({ key: 'layout.type', input: expect.objectContaining({ kind: 'choice', values: ['fill', 'mat', 'auto'] }), default: { panel: 'auto', view: 'auto' } }),
    )
    expect(options).toContainEqual(
      expect.objectContaining({ key: 'layout.cropShare', unit: '%', default: { panel: 85, view: 85 }, when: { key: 'layout.type', is: 'auto' } }),
    )
    expect(options).toContainEqual(
      expect.objectContaining({ key: 'layout.matShare', unit: '%', default: { panel: 20, view: 20 }, when: { key: 'layout.type', is: 'auto' } }),
    )
    expect(options).toContainEqual(expect.objectContaining({ key: 'lift.roomLux', input: expect.objectContaining({ kind: 'number', nullable: true }) }))
  })

  it('name the render options, generated from the render tasks', async () => {
    const doc = (await (await app.request('/openapi.json')).json()) as { components: { schemas: Record<string, any> } }
    expect(Object.keys(doc.components.schemas)).toEqual(expect.arrayContaining(['EntryOptions', 'PanelOptions']))
    expect(doc.components.schemas.EntryOptions.properties.layout).toBeDefined()
    expect(doc.components.schemas.PanelOptions.properties.lift).toBeDefined()
  })
})
