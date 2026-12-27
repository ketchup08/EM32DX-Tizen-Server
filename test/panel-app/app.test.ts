import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import appJs from '../../panel-app/app.ts?script'

/** The built app.js in a page with nothing of the panel's APIs: what it requested. */
function start(window: Record<string, unknown>) {
  const requests: { method: string; url: string }[] = []
  class XMLHttpRequest {
    open(method: string, url: string) {
      requests.push({ method, url })
    }
    setRequestHeader() {}
    send() {}
  }
  const page = {
    XMLHttpRequest,
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {}, getElementById: () => null },
    setTimeout: () => 0,
    setInterval: () => 0,
    clearTimeout: () => {},
  }
  Object.assign(window, { addEventListener: () => {}, innerWidth: 2560, innerHeight: 1440 })
  runInNewContext(appJs, { ...page, window })
  return requests
}

describe('the built app.js', () => {
  it('is one plain script, which asks the server what to show', () => {
    expect(appJs).not.toMatch(/^\s*(import|export)\b/m)
    const window: Record<string, unknown> = { FRAME_SERVER: 'http://server/p/1', FRAME_BUILD: '2.0.0', FRAME_CODE: 'abc' }
    const asked = start(window).filter((r) => r.method === 'GET')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.url).toMatch(/^http:\/\/server\/p\/1\/panel\/next\?reason=start&build=2\.0\.0&code=abc&screen=2560x1440@1&/)
    expect(window.FrameApp).toMatchObject({ version: 'abc' })
  })

  it('does not start twice (the copy in the package after the server’s)', () => {
    expect(start({ FRAME_SERVER: 'http://server/p/1', FrameApp: {} })).toEqual([])
  })
})
