import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Context } from '../../src/lib/context.js'
import type { Panel } from '../../src/lib/panels/registry.js'
import { setup, URL_, withCerts as certify } from '../helpers/panel-app.js'

let ctx: Context
let env: NodeJS.ProcessEnv
let panel: Panel
let cleanup: () => void
beforeEach(() => ({ ctx, env, panel, cleanup } = setup()))
afterEach(() => cleanup())
const withCerts = () => certify(ctx)

describe('the package', () => {
  it('is not built without certificates', () => {
    expect(ctx.packages.ensure(panel)).toBeNull()
    expect(ctx.packages.ssspConfig(panel.id)).toBeNull()
  })

  it('is built per panel, with the panel’s own server URL, and only rebuilt when its source changes', () => {
    withCerts()
    const first = ctx.packages.ensure(panel)!
    expect(first.version).toBe('2.0.0')
    expect(ctx.packages.ensure(panel)!.version).toBe('2.0.0')

    const zip = unzipSync(readFileSync(ctx.packages.path(panel.id)))
    expect(strFromU8(zip['config.js']!)).toContain(`window.FRAME_SERVER = "${URL_}/p/${panel.id}"`)
    expect(strFromU8(zip['config.js']!)).toContain('window.FRAME_BUILD = "2.0.0"')
    expect(strFromU8(zip['config.xml']!)).toContain('version="2.0.0" viewmodes')
    expect(zip['signature1.xml']).toBeDefined()

    expect(ctx.packages.ssspConfig(panel.id)).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<widget>\n<ver>2.0.0</ver>\n<size>${first.size}</size>\n` +
        '<widgetname>EM32DX</widgetname>\n<webtype>tizen</webtype>\n</widget>\n',
    )

    env.PUBLIC_URL = 'http://10.0.0.3:37291'
    expect(ctx.packages.ensure(panel)!.version).toBe('2.0.1')
    withCerts()
    expect(ctx.packages.ensure(panel)!.version).toBe('2.0.2')
  })
})
