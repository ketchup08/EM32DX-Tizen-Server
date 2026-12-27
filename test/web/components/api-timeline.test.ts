import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../../web/src/api'

// The timeline API is addressed by the frame's user-given name, never its id.
describe('timeline API by name', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('GETs the by-name timeline with the limits', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ current: null, upcoming: [], recent: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await api.timeline('Living room', { upcoming: 2, recent: 3 })
    expect(fetch).toHaveBeenCalledWith(
      '/api/panels/by-name/Living%20room/timeline?upcoming=2&recent=3',
      expect.anything(),
    )
  })

  it('POSTs show/skip/back to the by-name paths', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ current: null, upcoming: [], recent: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    await api.showWork('Living room', 'p2')
    expect(fetch).toHaveBeenCalledWith(
      '/api/panels/by-name/Living%20room/timeline/show',
      expect.objectContaining({ method: 'POST' }),
    )

    await api.skipNext('Living room')
    expect(fetch).toHaveBeenCalledWith(
      '/api/panels/by-name/Living%20room/timeline/skip',
      expect.objectContaining({ method: 'POST' }),
    )

    await api.back('Living room')
    expect(fetch).toHaveBeenCalledWith(
      '/api/panels/by-name/Living%20room/timeline/back',
      expect.objectContaining({ method: 'POST' }),
    )
  })
})