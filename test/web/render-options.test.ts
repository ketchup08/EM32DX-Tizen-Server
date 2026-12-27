import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A browser-less stand-in for localStorage: the flag is persisted there, and
// the module reads it once, when it is first imported.
const memoryStorage = () => {
  const map = new Map<string, string>()
  return {
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: () => null,
    length: 0,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

describe('showRaw', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('localStorage', memoryStorage())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts on the stored flag', async () => {
    localStorage.setItem('preview.raw', '1')
    const { showRaw } = await import('../../web/src/render-options')
    expect(showRaw.value).toBe(true)
  })

  it('persists a change to the stored flag', async () => {
    const { showRaw } = await import('../../web/src/render-options')
    const { nextTick } = await import('vue')
    showRaw.value = true
    await nextTick()
    expect(localStorage.getItem('preview.raw')).toBe('1')
    showRaw.value = false
    await nextTick()
    expect(localStorage.getItem('preview.raw')).toBe('0')
  })
})
