import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context, createContext } from '../../src/lib/context.js'
import { createApp } from '../../src/server.js'
import { tempDir } from '../helpers/certs.js'
import { FakeClock } from '../helpers/fake-clock.js'

let ctx: Context
let app: ReturnType<typeof createApp>
let cleanup: () => void
let clock: FakeClock

beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  // 2026-12-15T11:00 Warsaw (the server's time zone for the crons), 10:00Z.
  clock = new FakeClock(Date.parse('2026-12-15T10:00:10Z'))
  ctx = createContext({ dataDir: tmp.dir, dbPath: ':memory:', env: { PUBLIC_URL: 'http://10.0.0.2:37291' }, app: { log: () => {}, clock } })
  app = createApp(ctx)
})
afterEach(() => cleanup())

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const COLORS: Record<string, string> = { red: '#ff0000', green: '#00aa00', blue: '#0000ff', yellow: '#cccc00', p1: '#00aaaa', p2: '#aa00aa', p3: '#aaa000', purple: '#880088' }
const pngOf = (color: string) => sharp({ create: { width: 40, height: 30, channels: 3, background: COLORS[color] } }).png().toBuffer()

async function addPanel() {
  return addPanelNamed('Living room')
}

async function addPanelNamed(name: string, host = '10.0.0.5') {
  const res = await post('/api/panels', { name, host, pin: '1234' })
  expect(res.status).toBe(201)
  return ((await res.json()) as { panel: { id: string; name: string } }).panel
}

interface Draft {
  type: 'image' | 'url' | 'playlist' | 'wake' | 'now'
  cron?: string | null
  /** An image/now picture: one of the seeded pictures (its upload index). */
  color?: string
  url?: string
  playlist?: number | null
  options?: Record<string, unknown>
}

/**
 * A panel with `colors` uploaded and a scheduler built from `entries` (a
 * `color` is that picture's upload index). Returns the panel, the picture ids
 * by color, and the scheduler as stored.
 */
async function seed(colors: string[], entries: Draft[]) {
  const panel = await addPanel()
  const form = new FormData()
  form.append(
    'scheduler',
    JSON.stringify({
      standby: 'wifi',
      entries: entries.map(({ color, ...rest }) => (color ? { ...rest, upload: colors.indexOf(color) } : rest)),
    }),
  )
  for (const color of colors) form.append('pictures', new File([await pngOf(color)], color, { type: 'image/png' }))
  const res = await app.request(`/api/panels/${panel.id}/scheduler`, { method: 'PUT', body: form })
  expect(res.status).toBe(200)
  const body = (await res.json()) as { status: { schedulerImages: { fileId: string; title: string }[]; scheduler: { entries: Draft[] } } }
  const idOf = (color: string) => body.status.schedulerImages.find((i) => i.title === color)!.fileId
  const ids = Object.fromEntries(colors.map((color) => [color, idOf(color)])) as Record<string, string>
  return { panel, ids, scheduler: body.status.scheduler }
}

/** A playlist of `colors` (in order), global, and its id. */
let playlistCount = 0
async function seedPlaylist(_panel: { id: string }, name: string, colors: string[]) {
  const playlistName = `${name} ${++playlistCount}`
  const created = (await (await app.request('/api/playlists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: playlistName }) })).json()) as { id: number }
  const form = new FormData()
  form.append('playlist', JSON.stringify({ name: playlistName, entries: colors.map((_, i) => ({ type: 'image', upload: i })) }))
  for (const color of colors) form.append('pictures', new File([await pngOf(color)], color, { type: 'image/png' }))
  const res = await app.request(`/api/playlists/${created.id}`, { method: 'PUT', body: form })
  expect(res.status).toBe(200)
  const body = (await res.json()) as { entries: { image: string }[] }
  return { id: created.id, ids: colors.map((_, i) => body.entries[i]!.image) as string[] }
}

/** Where the panel is in a playlist (its cursor), from the panel's status. */
const playlistCursor = async (panelId: string, playlistId: number) => {
  const status = (await (await app.request(`/api/panels/${panelId}`)).json()) as { status: { playlists: { id: number; cursor: number }[] } }
  return status.status.playlists.find((p) => p.id === playlistId)!.cursor
}

/** What /panel/next serves the panel's app next: the picture and its title. */
const ask = async (panelId: string) =>
  (await (await app.request(`/p/${panelId}/panel/next?reason=poll&charging=true`)).json()) as { image: string; title: string }

const getTimeline = async (panelId: string, query = '') => {
  const res = await app.request(`/api/panels/${panelId}/timeline${query}`)
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return (await res.json()) as {
    current: { pictureId: string; title: string } | null
    upcoming: { pictureId: string; title: string }[]
    recent: { at: string; event: string; pictureId: string | null; title: string | null; action: string | null }[]
  }
}

describe('GET /api/panels/{id}/timeline', () => {
  it('returns the current work, the upcoming works in order and no history yet', async () => {
    const { panel, ids } = await seed(['red', 'green', 'blue', 'yellow'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
      { type: 'image', cron: '10 12 * * *', color: 'blue' },
      { type: 'image', cron: '10 13 * * *', color: 'yellow' },
    ])

    const res = await app.request(`/api/panels/${panel.id}/timeline?upcoming=3`)
    expect(res.status).toBe(200)
    const view = await res.json()
    expect(view.current).toEqual({ pictureId: ids.red, title: 'red' })
    // In the order they come: 11:10 green, 12:10 blue, 13:10 yellow (not the repeated later days).
    expect(view.upcoming.map((w: { pictureId: string }) => w.pictureId)).toEqual([ids.green, ids.blue, ids.yellow])
    expect(view.recent).toEqual([])
  })

  it('is in the API docs, with its schemas', async () => {
    const doc = (await (await app.request('/openapi.json')).json()) as { paths: Record<string, unknown>; components: { schemas: Record<string, unknown> } }
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/api/panels/{id}/timeline', '/api/panels/{id}/timeline/show', '/api/panels/{id}/timeline/skip', '/api/panels/{id}/timeline/back']),
    )
    expect(doc.components.schemas).toEqual(expect.objectContaining({ PanelTimeline: expect.any(Object), TimelineWork: expect.any(Object), TimelineEntry: expect.any(Object) }))
  })

  it('reads by the panel’s name too, and reads do not change the scheduler or a playlist', async () => {
    const { panel, ids } = await seed(['red', 'green'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
    ])
    const { id: playlistId, ids: playlistIds } = await seedPlaylist(panel, 'Kitchen', ['p1', 'p2'])
    // A playlist entry after the two pictures: it adds the playlist's pictures to the line.
    const withPlaylist = await app.request(`/api/panels/${panel.id}/scheduler`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        standby: 'wifi',
        entries: [
          { type: 'image', cron: '10 9 * * *', image: ids.red },
          { type: 'playlist', cron: '10 11 * * *', playlist: playlistId },
          { type: 'image', cron: '10 12 * * *', image: ids.green },
        ],
      }),
    })
    expect(withPlaylist.status).toBe(200)

    const before = await (await app.request(`/api/panels/${panel.id}`)).json()
    const tl = await getTimeline(panel.id, '?upcoming=10')
    expect(tl.upcoming.slice(0, 2).map((w: { pictureId: string }) => w.pictureId)).toEqual([playlistIds[0]!, ids.green])
    // The playlist rotation is not taken by reading.
    expect(await playlistCursor(panel.id, playlistId)).toBe(0)
    // And the scheduler is the same one that was read before.
    expect((await (await app.request(`/api/panels/${panel.id}`)).json()).status.scheduler).toEqual(before.status.scheduler)
    // The name addresses the same panel (the name index from the name task).
    const byName = await (await app.request(`/api/panels/${encodeURIComponent(panel.name)}/timeline`)).json()
    expect(byName.current).toEqual(tl.current)
  })

  it('lists a playlist’s pictures as they come, without taking them', async () => {
    const { panel, ids } = await seed(['red', 'green'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
    ])
    const { id: playlistId, ids: playlistIds } = await seedPlaylist(panel, 'Kitchen', ['p1', 'p2', 'p3'])
    await app.request(`/api/panels/${panel.id}/scheduler`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        standby: 'wifi',
        entries: [
          { type: 'image', cron: '10 9 * * *', image: ids.red },
          { type: 'playlist', cron: '10 11 * * *', playlist: playlistId },
          { type: 'image', cron: '10 12 * * *', image: ids.green },
        ],
      }),
    })

    const tl = await getTimeline(panel.id, '?upcoming=10')
    // The playlist entry at 11:10 shows the playlist from its cursor (p1), then green at 12:10,
    // then the playlist again tomorrow (p2) — the cursor has not moved by reading.
    expect(tl.upcoming.slice(0, 2).map((w: { pictureId: string }) => w.pictureId)).toEqual([playlistIds[0]!, ids.green])
    expect(tl.upcoming.map((w: { pictureId: string }) => w.pictureId)).toContain(playlistIds[1]!)
    expect(await playlistCursor(panel.id, playlistId)).toBe(0)
    expect(playlistIds).toHaveLength(3)
  })
})

describe('timeline actions', () => {
  it('show-now shows a work at once, changes /panel/next and keeps the history', async () => {
    const { panel, ids } = await seed(['red', 'green', 'blue'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
      { type: 'image', cron: '10 12 * * *', color: 'blue' },
    ])
    expect((await ask(panel.id)).image).toContain(ids.red)

    const res = await post(`/api/panels/${panel.id}/timeline/show`, { workId: ids.green })
    expect(res.status).toBe(200)
    const view = await res.json()
    expect(view.current).toEqual({ pictureId: ids.green, title: 'green' })
    // The now entry gives way at the next scheduled picture (blue, 12:10); the 11:10 green entry is the same work.
    expect(view.upcoming[0].pictureId).toBe(ids.blue)

    // The device's next question serves the work, and the action is in the history.
    expect((await ask(panel.id)).image).toContain(ids.green)
    const events = (await (await app.request(`/api/panels/${panel.id}/events`)).json()) as { event: string; data: Record<string, unknown> }[]
    expect(events[0]).toMatchObject({ event: 'timeline', data: { action: 'show', file_id: ids.green, from_file_id: ids.red } })
    const recent = (await getTimeline(panel.id)).recent
    expect(recent[0]).toMatchObject({ event: 'timeline', action: 'show', pictureId: ids.green, title: 'green' })
  })

  it('skip shows the next work and back right after returns to the one before', async () => {
    const { panel, ids } = await seed(['red', 'green', 'blue'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
      { type: 'image', cron: '10 12 * * *', color: 'blue' },
    ])
    expect((await ask(panel.id)).image).toContain(ids.red)

    const skipped = await (await post(`/api/panels/${panel.id}/timeline/skip`, {})).json()
    expect(skipped.current).toEqual({ pictureId: ids.green, title: 'green' })
    expect((await ask(panel.id)).image).toContain(ids.green)

    const back = await (await post(`/api/panels/${panel.id}/timeline/back`, {})).json()
    expect(back.current).toEqual({ pictureId: ids.red, title: 'red' })
    expect((await ask(panel.id)).image).toContain(ids.red)
    // Both actions are in the history, newest first, each with the work it replaced.
    const recent = back.recent
    expect(recent).toHaveLength(2)
    expect(recent[0]).toMatchObject({ event: 'timeline', action: 'back', pictureId: ids.red, title: 'red' })
    expect(recent[1]).toMatchObject({ event: 'timeline', action: 'skip', pictureId: ids.green, title: 'green' })
  })

  it('show-now and skip answer 404 for a picture the panel does not have, and skip/back 409 when there is nothing to do', async () => {
    const { panel, ids } = await seed(['red', 'green'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
    ])
    expect((await post(`/api/panels/${panel.id}/timeline/show`, { workId: 'not-a-picture' })).status).toBe(404)
    // A picture of another panel is not this panel's work.
    const other = await addPanelNamed('Other room', '10.0.0.9')
    const otherForm = new FormData()
    otherForm.append('scheduler', JSON.stringify({ standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }))
    otherForm.append('pictures', new File([await pngOf('purple')], 'other', { type: 'image/png' }))
    const otherRes = await app.request(`/api/panels/${other.id}/scheduler`, { method: 'PUT', body: otherForm })
    expect(otherRes.status).toBe(200)
    const otherId = ((await otherRes.json()) as { status: { schedulerImages: { fileId: string }[] } }).status.schedulerImages[0]!.fileId
    expect((await post(`/api/panels/${panel.id}/timeline/show`, { workId: otherId })).status).toBe(404)

    // A panel with nothing but a wake entry: no next work; and a fresh panel with no history: no previous one.
    const empty = await addPanelNamed('Empty panel', '10.0.0.10')
    await app.request(`/api/panels/${empty.id}/scheduler`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ standby: 'deep', entries: [{ type: 'wake', cron: '0 7 * * *' }] }),
    })
    expect((await post(`/api/panels/${empty.id}/timeline/skip`, {})).status).toBe(409)
    expect((await post(`/api/panels/${empty.id}/timeline/back`, {})).status).toBe(409)
    expect((await getTimeline(empty.id)).current).toBeNull()
  })

  it('back goes to the work shown before the current one when the app reported it', async () => {
    const { panel, ids } = await seed(['red', 'green', 'blue'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
      { type: 'image', cron: '10 12 * * *', color: 'blue' },
    ])
    // The panel is on green (between its 11:10 and the next at 12:10), and the app reported red then green.
    clock.set(Date.parse('2026-12-15T10:30:00Z'))
    for (const color of ['red', 'green'] as const) {
      await app.request(`/p/${panel.id}/panel/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ event: 'shown', file_id: `${ids[color]}-2560x1440-00000000` }),
      })
    }
    // The panel is on green (the last shown), and back goes to red, not to some older picture.
    const current = await getTimeline(panel.id)
    expect(current.current).toEqual({ pictureId: ids.green, title: 'green' })
    const back = await (await post(`/api/panels/${panel.id}/timeline/back`, {})).json()
    expect(back.current).toEqual({ pictureId: ids.red, title: 'red' })
  })
})

describe('timeline under the lookup-by-name path', () => {
  it('reads, shows, skips and goes back by the panel’s name', async () => {
    const { panel, ids } = await seed(['red', 'green', 'blue'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
      { type: 'image', cron: '10 12 * * *', color: 'blue' },
    ])
    const base = `/api/panels/by-name/${encodeURIComponent(panel.name)}`

    const tl = await (await app.request(`${base}/timeline?upcoming=2`)).json()
    expect(tl.current).toEqual({ pictureId: ids.red, title: 'red' })
    expect(tl.upcoming.map((w: { pictureId: string }) => w.pictureId)).toEqual([ids.green, ids.blue])

    const shown = await (await post(`${base}/timeline/show`, { workId: ids.green })).json()
    expect(shown.current).toEqual({ pictureId: ids.green, title: 'green' })
    expect((await ask(panel.id)).image).toContain(ids.green)

    const skipped = await (await post(`${base}/timeline/skip`, {})).json()
    expect(skipped.current).toEqual({ pictureId: ids.blue, title: 'blue' })

    const back = await (await post(`${base}/timeline/back`, {})).json()
    expect(back.current).toEqual({ pictureId: ids.green, title: 'green' })
    expect(back.recent[0]).toMatchObject({ event: 'timeline', action: 'back', pictureId: ids.green })
  })

  it('answers 404 for an unknown name on the lookup-by-name timeline path', async () => {
    const res = await app.request('/api/panels/by-name/nothing-here/timeline')
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('No such panel')
  })

  it('previews a stored picture by the panel’s name, as the id path does', async () => {
    const { panel, ids } = await seed(['red', 'green'], [
      { type: 'image', cron: '10 9 * * *', color: 'red' },
      { type: 'image', cron: '10 11 * * *', color: 'green' },
    ])
    const base = `/api/panels/by-name/${encodeURIComponent(panel.name)}`

    const ok = await app.request(`${base}/preview/${ids.red}?w=320&target=view`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toContain('image/jpeg')
    const meta = await sharp(Buffer.from(await ok.arrayBuffer())).metadata()
    expect(meta.width).toBe(320) // laid out at the requested width

    // The same picture through the id path, and an unknown panel or picture 404s.
    const byId = await app.request(`/api/panels/${panel.id}/preview/${ids.red}?w=320&target=view`)
    expect(byId.status).toBe(200)
    expect((await sharp(Buffer.from(await byId.arrayBuffer())).metadata()).width).toBe(320)
    expect((await app.request(`${base}/preview/${ids.red}`)).status).toBe(200)
    expect((await app.request('/api/panels/by-name/nothing-here/preview/' + ids.red)).status).toBe(404)
    expect((await app.request(`${base}/preview/not-a-picture`)).status).toBe(404)
  })
})