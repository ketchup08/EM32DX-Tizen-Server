import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PanelActivity } from '../../../src/lib/panel-app/lifecycle/activity.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
import { picture, withCerts } from '../../helpers/panel-app.js'
import { pictureIn, setup, type AppTest } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

let test: AppTest
let ctx: AppTest['ctx']
let panel: AppTest['panel']
let cleanup: () => void

beforeEach(() => {
  test = setup()
  ctx = test.ctx
  panel = test.panel
  cleanup = test.cleanup
})
afterEach(() => cleanup())

/** A now entry with `title`, and the answer the app gets for it. */
async function showNow(data: Buffer | Promise<Buffer>, title: string, shown: string, when: string, reason: 'poll' | 'wake') {
  const image = await data
  ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }, [{ data: image, title }])
  return ctx.conversation.answer(panel, { reason, charging: false, shown }, at(when))
}

describe('the panel activity', () => {
  it('tracks a wake, the app, download progress and the picture on screen, then sleep', async () => {
    const first = await showNow(picture(16, 16, '#3a6'), 'Sunset', '', '2026-10-28T12:00', 'poll')
    ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: first.file_id, title: 'Sunset' }), at('2026-10-28T12:00:01'))
    ctx.conversation.report(panel.id, toReport({ event: 'displayed', file_id: first.file_id, title: 'Sunset' }), at('2026-10-28T12:00:02'))
    ctx.conversation.report(panel.id, toReport({ event: 'sleep' }), at('2026-10-28T12:00:03'))
    expect(ctx.activity.get(panel.id).phase).toBe('sleeping')

    // A new picture and a wake: the app connects, downloads, draws, and sleeps again.
    const second = await showNow(picture(16, 16, '#c36'), 'Moonrise', first.file_id, '2026-10-28T19:00', 'wake')
    const fileId = second.file_id

    let activity = ctx.activity.get(panel.id)
    expect(activity.phase).toBe('downloading')
    expect(activity.steps.map((s) => s.key)).toEqual(['wake', 'app', 'download'])
    expect(activity.image).toMatchObject({ fileId, title: 'Moonrise', loaded: 0, total: null })

    ctx.conversation.report(panel.id, toReport({ event: 'progress', file_id: fileId, loaded: 500, total: 1000 }), at('2026-10-28T19:00:01'))
    activity = ctx.activity.get(panel.id)
    expect(activity.phase).toBe('downloading')
    expect(activity.image).toMatchObject({ loaded: 500, total: 1000 })

    ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: fileId, title: 'Moonrise' }), at('2026-10-28T19:00:02'))
    expect(ctx.activity.get(panel.id).phase).toBe('rendering')
    ctx.conversation.report(panel.id, toReport({ event: 'displayed', file_id: fileId, title: 'Moonrise' }), at('2026-10-28T19:00:03'))
    activity = ctx.activity.get(panel.id)
    expect(activity.phase).toBe('displayed')
    expect(activity.steps.map((s) => s.key)).toEqual(['wake', 'app', 'download', 'render', 'display'])
    expect(activity.label).toContain('Moonrise')

    ctx.conversation.report(panel.id, toReport({ event: 'sleep' }), at('2026-10-28T19:00:04'))
    activity = ctx.activity.get(panel.id)
    expect(activity.phase).toBe('sleeping')
    expect(activity.wakeAt).toBe(ctx.status.of(panel).state.wakeAt)
    expect(activity.steps).toHaveLength(5)
    // The status the web UI gets carries it.
    expect(ctx.status.of(panel).activity.phase).toBe('sleeping')
  })

  it('shows installing, starting and rebooting as they happen', () => {
    expect(ctx.activity.installing(panel.id, 'launching').phase).toBe('installing')
    expect(ctx.activity.get(panel.id).label).toBe('Installing the app')
    expect(ctx.activity.starting(panel.id).label).toBe('Starting the app')
    expect(ctx.activity.rebooting(panel.id, '2.0.0').detail).toContain('2.0.0')

    // An answer that reboots for a newer package says so.
    withCerts(ctx)
    const pkg = ctx.packages.ensure(panel)!
    const reboot = ctx.conversation.answer(panel, { reason: 'poll', build: '0.0.1' }, at('2026-10-28T12:00'))
    expect(reboot.action).toBe('reboot')
    expect(ctx.activity.get(panel.id)).toMatchObject({ phase: 'rebooting', label: 'Restarting the panel' })
    expect(ctx.activity.get(panel.id).detail).toContain(pkg.version)
  })

  it('emits every change so the web UI can update it live', () => {
    const seen: string[] = []
    ctx.events.onAny((e) => {
      if (e.type === 'activityChanged') seen.push(e.activity.phase)
    })
    ctx.activity.wake(panel.id, 'a wake from the web UI')
    ctx.activity.connected(panel.id, true, 'resume')
    expect(seen).toEqual(['waking', 'app'])
  })

  it('keeps a panel asleep when the activity is idle and the state says so (the web fallback)', () => {
    // The tracker starts idle; PanelStatus exposes that, and the web falls back to state.asleep.
    expect(ctx.activity.get(panel.id).phase).toBe('idle')
    expect(ctx.status.of(panel).activity.phase).toBe('idle')
    const state = ctx.status.of(panel).state
    expect(state.active).toBe(false)
  })
})

describe('PanelActivity directly', () => {
  it('resets the cycle on a new wake and ignores polls while it is up', () => {
    const clock = { now: () => 0, setTimeout: () => () => {}, setInterval: () => () => {}, sleep: async () => {} }
    const events = { on: () => {}, onAny: () => {}, emit: () => {} } as unknown as ConstructorParameters<typeof PanelActivity>[1]
    const activity = new PanelActivity(clock, events)
    activity.wake('p', 'manual')
    activity.connected('p', true, 'resume')
    activity.downloading('p', 'f1', 'Sunset')
    activity.progress('p', 'f1', 10, 20)
    activity.rendering('p', 'f1', 'Sunset')
    activity.displayed('p', 'f1', 'Sunset')
    expect(activity.get('p').steps.map((s) => s.key)).toEqual(['wake', 'app', 'download', 'render', 'display'])
    // A poll does not add a step or move the current phase.
    const polled = activity.connected('p', false, 'poll')
    expect(polled.phase).toBe('displayed')
    expect(polled.steps).toHaveLength(5)
  })

  it('falls back to displayed when the app never reports it', () => {
    let now = 0
    const clock = { now: () => now, setTimeout: () => () => {}, setInterval: () => () => {}, sleep: async () => {} }
    const events = { on: () => {}, onAny: () => {}, emit: () => {} } as unknown as ConstructorParameters<typeof PanelActivity>[1]
    const activity = new PanelActivity(clock, events)
    activity.downloading('p', 'f1', 'Sunset')
    activity.rendering('p', 'f1', 'Sunset')
    now = 130_000
    const settled = activity.get('p')
    expect(settled.phase).toBe('displayed')
    expect(settled.steps.at(-1)?.key).toBe('display')
  })

  it('only reads in get(): the timed-out fallback is neither stored nor emitted until the next change', () => {
    let now = 0
    const emitted: string[] = []
    const clock = { now: () => now, setTimeout: () => () => {}, setInterval: () => () => {}, sleep: async () => {} }
    const events = { on: () => {}, onAny: () => {}, emit: (e: { activity: { phase: string } }) => emitted.push(e.activity.phase) } as unknown as ConstructorParameters<typeof PanelActivity>[1]
    const activity = new PanelActivity(clock, events)
    activity.rendering('p', 'f1', 'Sunset')
    now = 130_000
    emitted.length = 0
    expect(activity.get('p').phase).toBe('displayed')
    expect(activity.get('p').phase).toBe('displayed')
    expect(emitted).toEqual([])
    // A change stores the fallback first, then itself.
    activity.sleeping('p', null)
    expect(emitted).toEqual(['displayed', 'sleeping'])
    expect(activity.get('p').steps.at(-1)?.key).toBe('display')
  })

  it('marks the display done when the app sleeps without a displayed report', async () => {
    const first = await showNow(picture(16, 16, '#3a6'), 'Sunset', '', '2026-10-28T12:00', 'poll')
    ctx.conversation.report(panel.id, toReport({ event: 'shown', file_id: first.file_id, title: 'Sunset' }), at('2026-10-28T12:00:01'))
    expect(ctx.activity.get(panel.id).phase).toBe('rendering')
    ctx.conversation.report(panel.id, toReport({ event: 'sleep' }), at('2026-10-28T12:00:02'))
    const activity = ctx.activity.get(panel.id)
    expect(activity.phase).toBe('sleeping')
    expect(activity.steps.at(-1)?.key).toBe('display')
  })
})