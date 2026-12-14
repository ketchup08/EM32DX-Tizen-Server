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
