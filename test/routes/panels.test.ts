import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { CODE_VERSION } from '../../src/lib/panel-app/service.js'
import { createApp } from '../../src/server.js'
import { tempDir, testCertificates } from '../helpers/certs.js'

let ctx: Context
let app: ReturnType<typeof createApp>
let cleanup: () => void

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  ctx = createContext({ dataDir: tmp.dir, dbPath: ':memory:', env: { PUBLIC_URL: 'http://10.0.0.2:37291' }, apps: { log: () => {} } })
  app = createApp(ctx)
})
afterEach(() => cleanup())

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function addPanel() {
  const res = await post('/api/panels', { name: 'Hall', host: '10.0.0.5', pin: '1234' })
  expect(res.status).toBe(201)
  return ((await res.json()) as { panel: { id: string; pinSet: boolean } }).panel
}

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
    const scheduler = {
      standby: 'wifi',
      entries: [
        { type: 'wake', cron: '0 7 * * 1-5', image: null },
        { type: 'wake', cron: '0 */4 * * *', image: null },
        { type: 'wake', cron: '30 9 * * 0,6', image: null },
      ],
    }
    const put = (body: unknown) =>
      app.request(`/api/panels/${panel.id}/scheduler`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const before = (await (await app.request(`/api/panels/${panel.id}`)).json()) as { status: { scheduler: unknown } }
    expect(before.status.scheduler).toEqual({ standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *', image: null }] })

    const res = await put(scheduler)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: { scheduler: unknown; schedulerPending: boolean; nextImageAt: string | null } }
    expect(body.status).toMatchObject({ scheduler, schedulerPending: false })
    expect(body.status.nextImageAt).toBeNull() // only wake entries
    expect((await put({ ...scheduler, entries: [] })).status).toBe(200)
    expect((await put({ ...scheduler, standby: 'nap' })).status).toBe(422)
    expect((await put({ ...scheduler, entries: [{ type: 'wake', cron: '0 7 * *' }] })).status).toBe(422)
    expect((await put({ ...scheduler, entries: [{ type: 'image', cron: '0 7 * * *', image: null }] })).status).toBe(422)
  })

  it('saves the scheduler with its new pictures in one step, and serves them', async () => {
    const panel = await addPanel()
    const send = (scheduler: unknown, ...pictures: File[]) => {
      const form = new FormData()
      form.append('scheduler', typeof scheduler === 'string' ? scheduler : JSON.stringify(scheduler))
      for (const p of pictures) form.append('pictures', p)
      return app.request(`/api/panels/${panel.id}/scheduler`, { method: 'PUT', body: form })
    }
    const png = new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'morning.png', { type: 'image/png' })
    const jpeg = new File([Buffer.from('ffd8ffe001', 'hex')], 'evening.png', { type: 'image/png' }) // named wrong: the bytes count

    const res = await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', upload: 0 }, { type: 'image', cron: '0 19 * * *', upload: 1 }] }, png, jpeg)
    expect(res.status).toBe(200)
    type Body = { status: { scheduler: { entries: { image: string }[] }; schedulerImages: { fileId: string; fileName: string; title: string; mime: string }[] } }
    const { status } = (await res.json()) as Body
    const images = status.scheduler.entries.map((e) => status.schedulerImages.find((i) => i.fileId === e.image)!)
    expect(images).toMatchObject([
      { title: 'morning.png', mime: 'image/png' },
      { title: 'evening.png', mime: 'image/jpeg' },
    ])
    const served = await app.request(`/api/panels/${panel.id}/images/${images[1]!.fileName}`)
    expect(served.headers.get('Content-Type')).toBe('image/jpeg')

    // A single picture, and the stored ones kept by their file id.
    const kept = { type: 'image', cron: '0 7 * * *', image: images[0]!.fileId }
    expect((await send({ standby: 'deep', entries: [kept, { type: 'image', cron: '0 9 * * *', upload: 0 }] }, jpeg)).status).toBe(200)

    expect((await send('{', png)).status).toBe(422)
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', upload: 1 }] }, png)).status).toBe(400)
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', image: 'nope' }] })).status).toBe(400)
    const gif = new File([Buffer.from('GIF89a')], 'x.gif', { type: 'image/gif' })
    expect((await send({ standby: 'deep', entries: [{ type: 'image', cron: '0 7 * * *', upload: 0 }] }, gif)).status).toBe(400)
  })

  it('stores the picture from a form upload', async () => {
    const panel = await addPanel()
    const form = new FormData()
    form.append('file', new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'sunset.png', { type: 'image/png' }))
    const res = await app.request(`/api/panels/${panel.id}/image`, { method: 'POST', body: form })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ title: 'sunset.png', mime: 'image/png' })
    const image = await app.request(`/api/panels/${panel.id}/image`)
    expect(image.headers.get('Content-Type')).toBe('image/png')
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
    expect(ctx.apps.state(panel.id)).toMatchObject({ active: true, battery: 80, charging: true, build: '2.0.0' })
  })

  it('serves the default picture the answer names until one is uploaded', async () => {
    const panel = await addPanel()
    const answer = (await (await app.request(`/p/${panel.id}/panel/next?reason=start`)).json()) as { image: string }
    const res = await app.request(new URL(answer.image).pathname)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/png')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000)
    expect((await app.request(`/p/${panel.id}/panel/images/other.png`)).status).toBe(404)
  })

  it('takes reports sent as text/plain and keeps them per panel', async () => {
    const panel = await addPanel()
    const res = await app.request(`/p/${panel.id}/panel/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ event: 'shown', file_id: 'abc', build: '2.0.0' }),
    })
    expect(res.status).toBe(200)
    expect(ctx.apps.state(panel.id).shown).toBe('abc')
    const events = (await (await app.request(`/api/panels/${panel.id}/events`)).json()) as { event: string }[]
    expect(events[0]).toMatchObject({ event: 'shown', data: { file_id: 'abc' } })
  })
})
