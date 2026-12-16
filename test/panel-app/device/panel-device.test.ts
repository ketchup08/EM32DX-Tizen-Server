import { describe, expect, it } from 'vitest'
import { MdcAuthError, MdcConnectionError } from '../../../src/lib/mdc/index.js'
import { NotReady, PanelAppError } from '../../../src/lib/panel-app/errors.js'
import { tryMdc } from '../../../src/lib/panel-app/device/panel-device.js'

describe('an MDC errand as an outcome', () => {
  it('tells a panel that does not answer from one that says no or is not ready, and lets other errors through', async () => {
    expect(await tryMdc(async () => 7)).toEqual({ ok: true, value: 7 })
    expect(await tryMdc(() => Promise.reject(new MdcConnectionError('timed out')))).toEqual({ ok: false, reason: 'unreachable', message: 'timed out' })
    expect(await tryMdc(() => Promise.reject(new MdcAuthError('PIN rejected')))).toEqual({ ok: false, reason: 'refused', message: 'PIN rejected' })
    expect(await tryMdc(() => Promise.reject(new NotReady("set the panel's MDC PIN first")))).toMatchObject({ ok: false, reason: 'not-ready' })
    await expect(tryMdc(() => Promise.reject(new PanelAppError('at most one now entry')))).rejects.toThrow('at most one now entry') // a wrong request is no outcome
    await expect(tryMdc(() => Promise.reject(new TypeError('a bug')))).rejects.toThrow('a bug')
  })
})
