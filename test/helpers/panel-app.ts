import sharp from 'sharp'
import type { Clock } from '../../src/lib/clock.js'
import { type Context, createContext } from '../../src/lib/context.js'
import type { MatColour } from '../../src/lib/panel-app/render/mat-board.js'
import { FILL_OPTIONS, type RenderOptions } from '../../src/lib/panel-app/render/index.js'
import type { Hello } from '../../src/lib/panel-app/protocol/hello.js'
import { renderName, SCREEN, type ScreenSize, specOf } from '../../src/lib/panel-app/pictures/render-specs.js'
import type { SchedulerChange } from '../../src/lib/panel-app/scheduler/editor.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { tempDir, testCertificates } from './certs.js'

/*
 * What the panel app's tests share: one server (Context) with one panel per
 * test, pictures, and the scheduler entries they are given.
 */

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1])
export const URL_ = 'http://10.0.0.2:37291'
export const BATTERY: Hello = { reason: 'wake', charging: false, battery: 80 }

/** The picture of a rendered file id: its first 16 characters. */
export const pictureIn = (answer: { file_id: string }) => answer.file_id.slice(0, 16)
/** The name of the panel's copy of a picture with an entry's options (render-specs.ts), as an answer gives it; with the panel's own options. */
export const nameFor = (panel: Pick<Panel, 'options'>, fileId: string, options: RenderOptions = {}, size: ScreenSize = SCREEN.landscape) =>
  renderName(specOf(panel, fileId, options, size))
/** Options: filling the screen. */
export const FILL = FILL_OPTIONS
/** Options: in a passe-partout. */
export const matIn = (colour: MatColour, margin = 20): RenderOptions => ({ layout: { type: 'mat', mat: { colour, margin } } })
/** The panel's options with the light in its room. */
export const inRoom = (roomLux: number | null): RenderOptions => ({ lift: { roomLux } })
/** A real picture, for rendering. */
export const picture = (width: number, height: number, background = '#3a6') =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()

export type Entry = SchedulerChange['entries'][number]
// A test picture goes with every scheduler: the entries made by image(cron) show it.
export const TEST_PICTURE = { data: PNG, title: 'test.png' }
/** A picture entry: with the test picture, or a stored one by its file id. */
export const image = (cron: string, picture?: string): Entry => (picture ? { type: 'image', cron, image: picture } : { type: 'image', cron, upload: 0 })
/** An image entry showing the new picture `upload` sent with the scheduler. */
export const fresh = (cron: string, upload: number): Entry => ({ type: 'image', cron, upload })
export const wake = (cron: string): Entry => ({ type: 'wake', cron })

export interface AppTest {
  ctx: Context
  /** The server's environment: PUBLIC_URL can be changed or removed. */
  env: NodeJS.ProcessEnv
  /** A panel with a PIN (no MAC). */
  panel: Panel
  cleanup: () => void
}

/** A fresh server in a temporary folder, with one panel; `download`: how url entries download their pictures. */
export function setup({ download, clock }: { download?: (url: string) => Promise<Uint8Array>; clock?: Clock } = {}): AppTest {
  const tmp = tempDir()
  const env: NodeJS.ProcessEnv = { PUBLIC_URL: URL_ }
  const ctx = createContext({
    dataDir: tmp.dir,
    dbPath: ':memory:',
    env,
    app: { mdc: { commandIntervalMs: 0, timeoutMs: 1000 }, log: () => {}, clock, download: download ?? (() => Promise.reject(new Error('no downloads here'))) },
  })
  const panel = ctx.panels.add({ name: 'Living room', host: '127.0.0.1', pin: '0000' })
  return { ctx, env, panel, cleanup: tmp.cleanup }
}

/** Signing certificates, so packages are built. */
export const withCerts = (ctx: Context) => ctx.certs.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true })
