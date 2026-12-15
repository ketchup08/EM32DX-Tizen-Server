import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../src/lib/context.js'
import { panelDir } from '../../src/lib/panel-app/paths.js'
import type { Presentation } from '../../src/lib/panel-app/presentation.js'
import { nowEntry } from '../../src/lib/panel-app/scheduler.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { BATTERY, picture, setup } from '../helpers/panel-app.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
beforeEach(() => ({ ctx, panel, cleanup } = setup()))
afterEach(() => cleanup())

/** A preview as the routes make it: the picture laid out for the panel's screen. */
const previewOf = (panel: Panel, picture: string | Uint8Array, presentation: Presentation, width: number) =>
  ctx.renders.preview(panel.id, ctx.screen.size(panel, ctx.states.get(panel.id)), picture, presentation, width)

describe('pictures', () => {
  it('are served as uploaded; one set by hand before the now entry moves over at start', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 2])
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0 }] }, [{ data: JPEG, title: 'evening' }])
    const info = ctx.pictures.list(panel.id)[0]!
    expect(ctx.pictures.file(panel.id, info.fileName)).toEqual({ data: JPEG, mime: 'image/jpeg' })
    expect(ctx.pictures.file(panel.id, 'other.jpg')).toBeNull()

    // As migration 0008 leaves it: the row is there, the file still in images/.
    const dir = panelDir(ctx.dataDir, panel.id)
    mkdirSync(join(dir, 'images'))
    renameSync(join(dir, 'scheduler-images', info.fileName), join(dir, 'images', info.fileName))
    expect(ctx.pictures.file(panel.id, info.fileName)).toBeNull()
    ctx.pictures.moveLegacy()
    expect(ctx.pictures.file(panel.id, info.fileName)).toEqual({ data: JPEG, mime: 'image/jpeg' })
    expect(existsSync(join(dir, 'scheduler-images', info.fileName))).toBe(true)
    expect(existsSync(join(dir, 'images', info.fileName))).toBe(false)
  })

  it('are rendered for the screen when the panel asks, kept, and previewed', async () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0, presentationConfig: { colour: 'black', margin: 30 } }] }, [{ data: await picture(300, 200) }])
    const fileId = nowEntry(ctx.schedulers.get(panel.id))!.image!
    const file = ctx.conversation.answer(panel, BATTERY).file_id
    expect(file).toBe(`${fileId}-mat-black-30-2560x1440`)
    const jpeg = (await ctx.renders.rendered(panel.id, file))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 2560, height: 1440 })
    expect(await ctx.renders.rendered(panel.id, file)).toEqual(jpeg) // kept
    const view = (await ctx.renders.rendered(panel.id, file, { target: 'view' }))!
    expect(view).not.toEqual(jpeg) // the web UI's view: not graded, the board not in inks
    expect(await ctx.renders.rendered(panel.id, file, { target: 'view' })).toEqual(view)
    const preview = (await previewOf(panel, fileId, { presentationType: 'fill', presentationConfig: {} }, 320))!
    expect(await sharp(preview).metadata()).toMatchObject({ width: 320, height: 180 })
    const unsaved = (await previewOf(panel, await picture(100, 100), { presentationType: 'mat', presentationConfig: { colour: 'white', margin: 20 } }, 160))!
    expect(await sharp(unsaved).metadata()).toMatchObject({ width: 160, height: 90 })
    await expect(previewOf(panel, Buffer.from('GIF89a'), { presentationType: 'fill', presentationConfig: {} }, 160)).rejects.toThrow('PNG and JPEG')
    expect(await previewOf(panel, '0123456789abcdef', { presentationType: 'fill', presentationConfig: {} }, 160)).toBeNull()

    // Another presentation: the old rendering goes once the panel no longer follows it.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', image: fileId, presentationType: 'fill' }] })
    ctx.conversation.answer(panel, BATTERY)
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', image: fileId, presentationType: 'fill' }] })
    const rendered = readdirSync(join(panelDir(ctx.dataDir, panel.id), 'rendered'))
    expect(rendered).not.toContain(`${file}.jpg`)
  }, 30_000) // the panel's render of the whole screen

  it('are lifted for a dim room: the light at the panel names a new file, so the panel draws it again', async () => {
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'now', upload: 0, presentationType: 'fill' }] }, [{ data: await picture(300, 200) }])
    const plain = ctx.conversation.answer(panel, BATTERY).file_id
    panel = ctx.panels.update(panel.id, { name: panel.name, host: panel.host, roomLux: 28 })
    expect(ctx.panels.update(panel.id, { name: panel.name, host: panel.host }).roomLux).toBe(28) // left out: kept
    const lifted = ctx.conversation.answer(panel, BATTERY).file_id
    expect(lifted).toBe(`${plain}-lift1.05`)
    const jpeg = (await ctx.renders.rendered(panel.id, lifted))!
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 2560, height: 1440 })
    expect(jpeg).not.toEqual(await ctx.renders.rendered(panel.id, plain))
    expect(await ctx.renders.rendered(panel.id, `${plain}-lift9`)).toBeNull() // more than any room gets
    panel = ctx.panels.update(panel.id, { name: panel.name, host: panel.host, roomLux: null })
    expect(ctx.conversation.answer(panel, BATTERY).file_id).toBe(plain)
  }, 30_000) // two of the panel's renders of the whole screen
})
