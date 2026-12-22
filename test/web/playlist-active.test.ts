import { describe, expect, it } from 'vitest'
import { currentEntryId } from '../../web/src/composables/usePlaylistEditor'

/** A playlist's rotation: entry ids in order, the cursor (the next picture to take) and when it last took one. */
function list(ids: number[], cursor: number, lastTakenAt: string | null) {
  return { entries: ids.map((id) => ({ id })), cursor, lastTakenAt }
}

describe('the entry a playlist shows right now', () => {
  it('is the entry at the cursor when nothing was taken since the last save', () => {
    expect(currentEntryId(list([1, 2, 3], 0, null))).toBe(1)
    expect(currentEntryId(list([1, 2, 3], 2, null))).toBe(3)
  })

  it('is the entry before the cursor once one was taken, wrapping around', () => {
    const taken = '2026-12-22T12:00:00.000Z'
    expect(currentEntryId(list([1, 2, 3], 1, taken))).toBe(1)
    expect(currentEntryId(list([1, 2, 3], 0, taken))).toBe(3)
  })

  it('is null for an empty playlist', () => {
    expect(currentEntryId(list([], 0, null))).toBe(null)
  })
})