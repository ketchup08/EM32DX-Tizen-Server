import { describe, expect, it } from 'vitest'
import type { PanelWithStatus } from '../../web/src/api.js'
import { samePicture, screenPictures } from '../../web/src/panel-showing.js'

const PANEL = { lift: { roomLux: 20 }, sharpen: { amount: 0.5 } }

/** A panel that should show `new` and reports `shown`, with `screen` the picture behind that; `next` what a waiting scheduler brings. */
function panel(shown: string | null, screen: { fileId: string; options: object } | null, next: string | null = null): PanelWithStatus {
  const showing = (fileId: string) => ({ file: fileId, image: { fileId, title: fileId }, options: {} })
  return {
    panel: { options: PANEL },
    status: { state: { shown }, showing: showing('new'), screen, pendingShowing: next ? showing(next) : null },
  } as unknown as PanelWithStatus
}

describe('screenPictures', () => {
  it('nothing pending once the panel shows its picture', () => {
    expect(screenPictures(panel('new', { fileId: 'new', options: {} }))).toEqual({ current: { fileId: 'new', options: PANEL, title: 'new' }, pending: null, bare: false })
  })

  it("the old picture on the screen, the new one pending, each with its entry's options over the panel's", () => {
    const { current, pending } = screenPictures(panel('old', { fileId: 'old', options: { lift: { roomLux: 40 } } }))
    expect(current).toEqual({ fileId: 'old', options: { lift: { roomLux: 40 }, sharpen: { amount: 0.5 } } })
    expect(pending?.fileId).toBe('new')
  })

  it("a waiting scheduler change's picture is pending, the screen's own up to date", () => {
    const { current, pending } = screenPictures(panel('new', { fileId: 'new', options: {} }, 'later'))
    expect(current.fileId).toBe('new')
    expect(pending?.fileId).toBe('later')
  })

  it('the screen not known: the new picture stands for it, pending as itself', () => {
    const { current, pending } = screenPictures(panel('gone', null))
    expect(current.fileId).toBe('new')
    expect(samePicture(current, pending!)).toBe(true)
  })
})
